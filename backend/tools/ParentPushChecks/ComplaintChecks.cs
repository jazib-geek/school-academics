using System.Security.Claims;
using System.Text.Json;
using System.Threading.Channels;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Options;
using School.Application.Common;
using School.Application.DTOs;
using School.Application.Interfaces;
using School.Application.Services;
using School.Infrastructure.Data;
using School.Infrastructure.Entities;

internal static class ComplaintChecks
{
    public static async Task RunAsync()
    {
        await using var connection = new SqliteConnection("Data Source=:memory:"); await connection.OpenAsync();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlite(connection).Options);
        Type[] types = [typeof(StudentFamilyDetail),typeof(Student),typeof(Section),typeof(User),typeof(UserRight),typeof(ParentPushDevice),
            typeof(ParentComplaintSetting),typeof(ParentComplaint),typeof(ParentComplaintEvent),typeof(ParentComplaintRead),typeof(ParentComplaintDelivery),typeof(CampusRealtimeNotification),typeof(CampusRealtimeNotificationRead)];
        foreach (var type in types) {
            var entity=db.Model.FindEntityType(type)!;var table=StoreObjectIdentifier.Table(entity.GetTableName()!,entity.GetSchema());
            var keys=entity.FindPrimaryKey()!.Properties;
            var columns=entity.GetProperties().Select(p=>{
                var clr=Nullable.GetUnderlyingType(p.ClrType)??p.ClrType; var integer=clr==typeof(int)||clr==typeof(long)||clr==typeof(bool);
                return $"\"{p.GetColumnName(table)}\" {(integer?"INTEGER":"TEXT")}{(keys.Count==1&&p==keys[0]?" PRIMARY KEY":"")}{(!p.IsNullable&&!keys.Contains(p)?" NOT NULL":"")}{(integer && !keys.Contains(p) ? " DEFAULT 0" : "")}";
            }).ToList();
            if(keys.Count>1)columns.Add("PRIMARY KEY("+string.Join(",",keys.Select(p=>"\""+p.GetColumnName(table)+"\""))+")");
            await db.Database.ExecuteSqlRawAsync($"CREATE TABLE \"{table.Name}\" ({string.Join(",",columns)})");
            if(type.Name.StartsWith("ParentComplaint"))foreach(var index in entity.GetIndexes().Where(i=>i.IsUnique)){
                await db.Database.ExecuteSqlRawAsync($"CREATE UNIQUE INDEX \"{index.GetDatabaseName()}\" ON \"{table.Name}\" ({string.Join(",",index.Properties.Select(p=>"\""+p.GetColumnName(table)+"\""))}) {(index.GetFilter()==null?"":"WHERE "+index.GetFilter())}");
            }
        }
        db.AddRange(new ParentComplaintSetting(),new StudentFamilyDetail{ID=1,FamilyID=101,IsActive=true,FatherName="Parent One"},new StudentFamilyDetail{ID=2,FamilyID=202,IsActive=true,FatherName="Parent Two"},
            new Student{Reg_Id=11,Family_Code=101,IsActive=true,FullName="Child One"},new Student{Reg_Id=12,Family_Code=101,IsActive=true,FullName="Sibling"},new Student{Reg_Id=22,Family_Code=202,IsActive=true,FullName="Other Child"},
            new User{ID=1,Username="admin",IsActive=true,IsSuperAdmin=true},new User{ID=2,Username="viewer",IsActive=true},new UserRight{ID=1,UserName="viewer",ModuleCode="view_parent_complaints",HasAccess=true},
            new ParentPushDevice{Id=1,FamilyDbId=1,IsActive=true,RegistrationVersion=Guid.NewGuid(),InstallationId=Guid.NewGuid(),Token="parent-one",TokenHash="one"},
            new ParentPushDevice{Id=2,FamilyDbId=2,IsActive=true,RegistrationVersion=Guid.NewGuid(),InstallationId=Guid.NewGuid(),Token="parent-two",TokenHash="two"});
        await db.SaveChangesAsync();db.ChangeTracker.Clear();
        var sink=new ComplaintSink();
        var tenant=new TenantContext { Campus="dc" };
        var campusNotifications=new CampusNotificationService(db,tenant,sink);
        var controller=new School.API.Controllers.NotificationsController(sink,campusNotifications,tenant) {
            ControllerContext=new Microsoft.AspNetCore.Mvc.ControllerContext { HttpContext=new Microsoft.AspNetCore.Http.DefaultHttpContext {User=new ClaimsPrincipal(new ClaimsIdentity([new Claim("FamilyDbId","1"),new Claim("FamilyID","101")],"test"))} }
        };
        Check(await controller.GetRecent(default) is Microsoft.AspNetCore.Mvc.UnauthorizedResult,"parent token cannot consume campus alert history");
        var service=new ParentComplaintService(db,Options.Create(new ParentPushOptions{Enabled=true}));
        await CheckIssuedCampusTokens(db, service, campusNotifications, tenant);
        static ClaimsPrincipal Claims(params (string,string)[] claims)=>new(new ClaimsIdentity(claims.Select(c=>new Claim(c.Item1,c.Item2)),"test"));
        var parent=await service.ActorAsync(Claims(("FamilyDbId","1"),("FamilyID","101")),true,false,default);
        var staff=await service.ActorAsync(Claims(("FamilyDbId","1"),("FamilyID","")),false,false,default);
        var viewer=await service.ActorAsync(Claims(("FamilyDbId","2"),("FamilyID","")),false,false,default);
        await Fails(403,()=>service.ActorAsync(Claims(("FamilyDbId","1"),("FamilyID","101")),false,false,default),"family token cannot impersonate campus user with same numeric ID");
        await Fails(403,()=>service.ActorAsync(Claims(("FamilyDbId","1"),("AuthSource","Employee")),false,false,default),"employee tokens cannot access campus complaints");
        await Fails(403,()=>service.ActorAsync(Claims(("FamilyDbId","1"),("FamilyID","202")),true,false,default),"family claim mismatch rejected");
        Check(!await service.EnabledAsync(default),"complaints default off");
        var create=new ComplaintCommand{RequestId=Guid.NewGuid(),StudentId=11,Subject="Transport safety",Category="transport",Body="Please investigate.",IncidentDate=PakistanTime.Today};
        await Fails(404,()=>service.CreateAsync(parent,create,default),"disabled campus blocks creation");
        await service.SetEnabledAsync(staff,true,default);
        var expectedCategories = new[] { "academics", "class_test", "exams", "facilities", "fees", "homework", "syllabus", "other" };
        Check(ParentComplaintService.Categories.Select(c=>c.Code).SequenceEqual(expectedCategories), "new category catalog contains exactly eight choices in requested order");
        var available = Json(await service.AvailabilityAsync(parent,default));
        Check(available.GetProperty("categories").GetArrayLength()==8, "parent availability advertises only the replacement categories");
        await Fails(403,()=>service.CreateAsync(parent,new(){RequestId=Guid.NewGuid(),StudentId=22,Category="other",Subject="No",Body="No"},default),"parent cannot submit for another family");
        await Fails(400,()=>service.CreateAsync(parent,new(){RequestId=Guid.NewGuid(),StudentId=11,Category="invalid",Subject="No",Body="No"},default),"unknown backend category rejected");
        await Fails(400,()=>service.CreateAsync(parent,new(){RequestId=Guid.NewGuid(),StudentId=11,Category="other",Subject="No",Body="No",IncidentDate=PakistanTime.Today.AddDays(1)},default),"future incident date rejected");
        await Fails(400,()=>service.CreateAsync(parent,new(){RequestId=Guid.NewGuid(),StudentId=11,Category="other",Subject="Rollback",Body=new string('x',2001)},default),"validation error after insert rolls back transaction");
        Check(!await db.Set<ParentComplaint>().AnyAsync()&&!await db.Set<ParentComplaintEvent>().AnyAsync()&&!await db.CampusRealtimeNotifications.AnyAsync(),"rollback leaves no complaint, event or notification");
        var result=await service.CreateAsync(parent,create,default);var id=Json(result).GetProperty("complaint").GetProperty("Id").GetInt32();
        await service.CreateAsync(parent,create,default);
        Check(await db.Set<ParentComplaint>().CountAsync()==1&&await db.Set<ParentComplaintEvent>().CountAsync()==1,"retry of creation is idempotent");
        Check(await db.CampusRealtimeNotifications.CountAsync()==1&&await db.Set<ParentComplaintDelivery>().CountAsync(d=>d.DeviceId==1)==1&&!await db.Set<ParentComplaintDelivery>().AnyAsync(d=>d.DeviceId==2),"event, portal alert and correct-family push staged together");
        await Fails(409,()=>service.CreateAsync(parent,new(){RequestId=Guid.NewGuid(),StudentId=11,Category="other",Subject="Second",Body="Second"},default),"one active complaint per child");
        db.ChangeTracker.Clear();db.Add(new ParentComplaint{StudentId=11,FamilyId=101,FamilyDbId=1,RequestId=Guid.NewGuid()});
        try {await db.SaveChangesAsync();throw new Exception("Unique index missing");} catch(DbUpdateException){Check(true,"database unique index enforces active slot independently of API");}db.ChangeTracker.Clear();
        var other=await service.ActorAsync(Claims(("FamilyDbId","2"),("FamilyID","202")),true,false,default);
        await Fails(404,()=>service.DetailAsync(other,id,default),"another family cannot read complaint thread");
        await Fails(403,()=>service.UpdateAsync(viewer,id,new(){RequestId=Guid.NewGuid(),Revision=1,Body="no"},default),"view-only staff cannot reply");
        var first=await db.Set<ParentComplaintEvent>().Select(e=>e.Id).SingleAsync();
        await service.DetailAsync(staff,id,default);
        await service.ReadAsync(staff,id,first,default);
        Check(Json(await service.SummaryAsync(staff,default)).GetProperty("unreadCount").GetInt32()==1&&Json(await service.SummaryAsync(viewer,default)).GetProperty("unreadCount").GetInt32()==1,"viewing or legacy read calls keep complaint unread for all staff until a response");
        Check(Json(await service.ListAsync(staff,new(){Unread=true},default)).GetProperty("total").GetInt32()==1,"unread roster agrees with reception summary");
        var update=new ComplaintCommand{RequestId=Guid.NewGuid(),Revision=1,Action="await_parent",Body="Which bus?"};
        await service.UpdateAsync(staff,id,update,default);await service.UpdateAsync(staff,id,update,default);
        Check(await db.Set<ParentComplaintEvent>().CountAsync()==2,"event retry does not duplicate notification");
        await service.ReadAsync(staff,id,first,default);
        Check(Json(await service.SummaryAsync(staff,default)).GetProperty("unreadCount").GetInt32()==0&&Json(await service.SummaryAsync(viewer,default)).GetProperty("unreadCount").GetInt32()==0,"saved response clears pending flag for the entire reception");
        Check(Json(await service.SummaryAsync(parent,default)).GetProperty("unreadCount").GetInt32()==1,"parent still sees unread campus updates");
        var responseId=await db.Set<ParentComplaintEvent>().MaxAsync(e=>e.Id);
        await service.ReadAsync(parent,id,responseId,default);
        Check(Json(await service.SummaryAsync(parent,default)).GetProperty("unreadCount").GetInt32()==0,"parent timeline retains normal read acknowledgements");
        await Fails(400,()=>service.ReadAsync(staff,id,long.MaxValue,default),"cannot mark unseen/future event read");
        await Fails(409,()=>service.UpdateAsync(parent,id,new(){RequestId=Guid.NewGuid(),Revision=1,Body="stale"},default),"stale revision prevents lost update");
        await service.UpdateAsync(parent,id,new(){RequestId=Guid.NewGuid(),Revision=2,Body="Bus 3"},default);
        Check((await db.Set<ParentComplaint>().AsNoTracking().SingleAsync()).Status=="in_progress","parent reply resumes work from awaiting parent");
        Check(Json(await service.SummaryAsync(staff,default)).GetProperty("unreadCount").GetInt32()==1,"new parent response makes complaint unread again");
        await service.UpdateAsync(staff,id,new(){RequestId=Guid.NewGuid(),Revision=3,Action="resolve",Body="Bus inspected"},default);
        await Fails(409,()=>service.CreateAsync(parent,new(){RequestId=Guid.NewGuid(),StudentId=11,Category="other",Subject="New",Body="No"},default),"resolved complaint keeps child slot until closure");
        await service.UpdateAsync(parent,id,new(){RequestId=Guid.NewGuid(),Revision=4,Action="reopen",Body="Issue persists"},default);
        await service.UpdateAsync(staff,id,new(){RequestId=Guid.NewGuid(),Revision=5,Action="assign",AssignedUserId=2},default);
        Check(Json(await service.SummaryAsync(staff,default)).GetProperty("unreadCount").GetInt32()==1,"assignment alone cannot clear an unanswered parent complaint");
        var parentView=Json(await service.DetailAsync(parent,id,default));
        Check(parentView.GetProperty("events").EnumerateArray().Where(e=>e.GetProperty("ActorSide").GetString()=="campus").All(e=>e.GetProperty("ActorName").GetString()=="Administration"),"parents see Administration for all historical and new campus actors");
        Check(parentView.GetProperty("events").EnumerateArray().Single(e=>e.GetProperty("Kind").GetString()=="assign").GetProperty("Body").GetString()=="Assigned to Administration.","assignment audit does not leak staff usernames to parents");
        Check(Json(await service.ListAsync(parent,new(),default)).GetProperty("items")[0].GetProperty("assignee").GetString()=="Administration","parent roster hides assignee username");
        Check(Json(await service.DetailAsync(staff,id,default)).GetProperty("events").EnumerateArray().Any(e=>e.GetProperty("ActorName").GetString()=="admin"),"campus timeline retains actual staff identity");
        Check(Json(await service.DetailAsync(staff,id,default)).GetProperty("events").EnumerateArray().Single(e=>e.GetProperty("Kind").GetString()=="assign").GetProperty("Body").GetString()=="Assigned to viewer.","campus assignment audit retains assignee identity");
        await service.UpdateAsync(staff,id,new(){RequestId=Guid.NewGuid(),Revision=6,Action="resolve",Body="Fixed and checked"},default);
        await service.UpdateAsync(parent,id,new(){RequestId=Guid.NewGuid(),Revision=7,Action="close",Body="Confirmed resolved"},default);
        await Fails(409,()=>service.UpdateAsync(parent,id,new(){RequestId=Guid.NewGuid(),Revision=8,Body="No"},default),"closed thread is immutable");
        await service.CreateAsync(parent,new(){RequestId=Guid.NewGuid(),StudentId=11,Category="facilities",Subject="New matter",Body="Please clean"},default);
        Check(await db.Set<ParentComplaint>().CountAsync()==2,"closure releases active slot for new complaint");
        var sender=new FakeSender{Result=ParentPushSendResult.Retry};var dispatcher=new ComplaintNotificationDispatcher(db,sink,sender,Options.Create(new ParentPushOptions{Enabled=true}));
        await dispatcher.DispatchAsync("dc",default);
        Check(sink.Calls.Count==9&&sender.ComplaintCalls.All(c=>c.StudentId==11&&c.FamilyDbId==1)&&await db.Set<ParentComplaintDelivery>().AllAsync(d=>d.Attempts==1&&d.CompletedAtUtc==null),"all meaningful events publish campus alerts and retry parent transient failures");
        await db.Set<ParentComplaintDelivery>().ExecuteUpdateAsync(s=>s.SetProperty(d=>d.NextAttemptUtc,DateTime.UtcNow.AddSeconds(-1)));
        sender.Result=ParentPushSendResult.Sent;await dispatcher.DispatchAsync("dc",default);
        Check(sink.Calls.Count==9&&await db.Set<ParentComplaintDelivery>().AllAsync(d=>d.CompletedAtUtc!=null),"portal outbox is not republished; parent retries complete");
        var rows=Json(await service.ListAsync(staff,new(){Search="Transport"},default));Check(rows.GetProperty("total").GetInt32()==1,"reception search finds complaint subject");
        Check((await campusNotifications.GetRecentForUserAsync(2,cancellationToken:default)).Count>0,"complaint alerts reach authorized viewer");
        await service.SetEnabledAsync(staff,false,default);
        Check((await campusNotifications.GetRecentForUserAsync(2,cancellationToken:default)).Count==0,"disabled feature also hides stored campus complaint alerts");
        await Fails(404,()=>service.DetailAsync(parent,id,default),"disabled campus hides existing parent thread");
        await Fails(404,()=>service.ListAsync(staff,new(),default),"disabled campus blocks reception");
        Check(await db.Set<ParentComplaint>().CountAsync()==2,"disabling retains complaint records");
        await service.SetEnabledAsync(staff,true,default);
        await db.Students.Where(s=>s.Reg_Id==11).ExecuteUpdateAsync(s=>s.SetProperty(c=>c.Family_Code,202));
        await Fails(404,()=>service.DetailAsync(parent,id,default),"child transfer revokes former family's complaint access");
        var leasedResult=Json(await service.CreateAsync(parent,new(){RequestId=Guid.NewGuid(),StudentId=12,Category="other",Subject="Sibling matter",Body="Please review"},default));
        var leasedId=leasedResult.GetProperty("complaint").GetProperty("Id").GetInt32();
        var leasedEvent=await db.Set<ParentComplaintEvent>().Where(e=>e.ComplaintId==leasedId).Select(e=>e.Id).SingleAsync();
        var beforeCalls=sender.ComplaintCalls.Count;var beforeAlerts=sink.Calls.Count;
        await db.Set<ParentComplaintEvent>().Where(e=>e.Id==leasedEvent).ExecuteUpdateAsync(s=>s.SetProperty(e=>e.LeaseUntilUtc,DateTime.UtcNow.AddMinutes(2)));
        await db.Set<ParentComplaintDelivery>().Where(d=>d.EventId==leasedEvent).ExecuteUpdateAsync(s=>s.SetProperty(d=>d.LeaseUntilUtc,DateTime.UtcNow.AddMinutes(2)));
        await dispatcher.DispatchAsync("dc",default);
        Check(sender.ComplaintCalls.Count==beforeCalls&&sink.Calls.Count==beforeAlerts,"another worker's active leases are respected");
        await db.Set<ParentComplaintEvent>().Where(e=>e.Id==leasedEvent).ExecuteUpdateAsync(s=>s.SetProperty(e=>e.LeaseUntilUtc,(DateTime?)null));
        await db.Set<ParentComplaintDelivery>().Where(d=>d.EventId==leasedEvent).ExecuteUpdateAsync(s=>s.SetProperty(d=>d.LeaseUntilUtc,(DateTime?)null));
        var rotatedVersion=Guid.NewGuid();
        await db.Set<ParentPushDevice>().Where(d=>d.Id==1).ExecuteUpdateAsync(s=>s.SetProperty(d=>d.RegistrationVersion,rotatedVersion));
        await dispatcher.DispatchAsync("dc",default);
        Check(sender.ComplaintCalls.Count==beforeCalls&&sink.Calls.Count==beforeAlerts+1,"rotated device registrations cannot receive old complaint deliveries");
        var pendingBefore=Json(await service.SummaryAsync(staff,default)).GetProperty("unreadCount").GetInt32();
        await service.UpdateAsync(staff,leasedId,new(){RequestId=Guid.NewGuid(),Revision=1,Action="start"},default);
        Check(Json(await service.SummaryAsync(staff,default)).GetProperty("unreadCount").GetInt32()==pendingBefore,"selecting and saving a status without a reply keeps complaint unread");
        await service.UpdateAsync(staff,leasedId,new(){RequestId=Guid.NewGuid(),Revision=2,Action="close",Body="Handled by the office"},default);
        Check(Json(await service.SummaryAsync(staff,default)).GetProperty("unreadCount").GetInt32()==pendingBefore-1,"staff closure clears an unanswered complaint");
        Check(Json(await service.ListAsync(staff,new(){Unread=true},default)).GetProperty("items").EnumerateArray().All(e=>e.GetProperty("Id").GetInt32()!=leasedId),"closed complaint is absent from unread filter");
        await using var sqlDb=new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlServer("Server=unused;Database=unused;Integrated Security=true;TrustServerCertificate=true").Options);
        var sqlService=new ParentComplaintService(sqlDb,Options.Create(new ParentPushOptions()));
        var unreadQuery=(IQueryable<ParentComplaint>)typeof(ParentComplaintService).GetMethod("Unread",System.Reflection.BindingFlags.NonPublic|System.Reflection.BindingFlags.Instance)!.Invoke(sqlService,[sqlDb.Set<ParentComplaint>(),staff])!;
        var sql=unreadQuery.Select(c=>new{c.Id,unread=unreadQuery.Select(u=>u.Id).Contains(c.Id)}).ToQueryString();
        Check(sql.Contains("EXISTS")&&sql.Contains("ActorSide")&&sql.Contains("Body"),"pending-response query and roster projection translate with production SQL Server provider without connecting");
        foreach (var category in expectedCategories.Concat(new[] { "behaviour", "transport", "administration", "staff_communication", "student_welfare" })) {
            var categoryResult=Json(await service.CreateAsync(parent,new(){RequestId=Guid.NewGuid(),StudentId=12,Category=category,Subject="Category check",Body="Fixture category verification"},default));
            var categoryId=categoryResult.GetProperty("complaint").GetProperty("Id").GetInt32();
            Check(categoryResult.GetProperty("complaint").GetProperty("Category").GetString()==category,$"category {category} accepted without rewriting stored code");
            Check(Json(await service.ListAsync(staff,new(){Category=category},default)).GetProperty("total").GetInt32()>0,$"category {category} remains filterable");
            await service.UpdateAsync(staff,categoryId,new(){RequestId=Guid.NewGuid(),Revision=1,Action="close",Body="Fixture complete"},default);
        }
    }
    static async Task CheckIssuedCampusTokens(AppDbContext db, ParentComplaintService service, CampusNotificationService notifications, TenantContext tenant)
    {
        // Exercise the actual issuer/validator rather than inventing a staff claim shape.
        var key = Convert.ToBase64String(System.Security.Cryptography.RandomNumberGenerator.GetBytes(64));
        var config = new Microsoft.Extensions.Configuration.ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?> {
            ["JwtSettings:Key"] = key, ["JwtSettings:Issuer"] = "campus-login-checks",
            ["JwtSettings:Audience"] = "school-checks", ["JwtSettings:DurationInMinutes"] = "43200"
        }).Build();
        var issuer = new School.Infrastructure.Services.TokenService(config);
        var handler = new System.IdentityModel.Tokens.Jwt.JwtSecurityTokenHandler();
        ClaimsPrincipal Issue(int? familyId, string? source = null) {
            var jwt = issuer.GenerateToken(1, familyId, "dc", source);
            return handler.ValidateToken(jwt, new Microsoft.IdentityModel.Tokens.TokenValidationParameters {
                ValidateIssuerSigningKey = true, IssuerSigningKey = new Microsoft.IdentityModel.Tokens.SymmetricSecurityKey(System.Text.Encoding.UTF8.GetBytes(key)),
                ValidateIssuer = true, ValidIssuer = "campus-login-checks", ValidateAudience = true, ValidAudience = "school-checks",
                ValidateLifetime = true, ClockSkew = TimeSpan.Zero
            }, out _);
        }
        var campus = Issue(null);
        Check(campus.HasClaim(c => c.Type == "FamilyID" && c.Value == ""), "issued and validated campus JWT retains the empty FamilyID claim");
        var sink = new ComplaintSink();
        School.API.Controllers.NotificationsController Controller(ClaimsPrincipal principal) => new(sink, notifications, tenant) {
            ControllerContext = new Microsoft.AspNetCore.Mvc.ControllerContext {
                HttpContext = new Microsoft.AspNetCore.Http.DefaultHttpContext { User = principal, Response = { Body = new MemoryStream() } }
            }
        };
        var controller = Controller(campus);
        Check(await controller.GetRecent(default) is Microsoft.AspNetCore.Mvc.OkObjectResult, "real campus JWT can load alerts without triggering a login redirect");
        Check(await controller.MarkAllRead(default) is Microsoft.AspNetCore.Mvc.OkObjectResult, "real campus JWT can acknowledge the general alert inbox");
        await controller.StreamNotifications(default);
        Check(controller.Response.StatusCode == 200 && controller.Response.ContentType == "text/event-stream", "real campus JWT opens the live alert stream");
        Check((await service.ActorAsync(campus, false, false, default)).UserId == 1, "real campus JWT can access complaint reception");
        Check((await service.ActorAsync(campus, false, true, default)).Settings, "real campus JWT can manage complaint settings with the required rights");
        var complaints = new School.API.Controllers.CampusComplaintsController(service) { ControllerContext = controller.ControllerContext };
        Check(await complaints.Availability(default) is Microsoft.AspNetCore.Mvc.OkObjectResult && await complaints.Settings(default) is Microsoft.AspNetCore.Mvc.OkObjectResult,
            "real campus JWT reaches complaint availability and settings controllers");
        var family = Issue(101);
        var employee = Issue(null, "Employee");
        foreach (var (principal, label) in new[] { (family, "parent"), (employee, "employee") }) {
            var blocked = Controller(principal);
            Check(await blocked.GetRecent(default) is Microsoft.AspNetCore.Mvc.UnauthorizedResult, $"real {label} JWT remains blocked from campus alert history");
            Check(await blocked.MarkAllRead(default) is Microsoft.AspNetCore.Mvc.UnauthorizedResult, $"real {label} JWT remains blocked from campus alert read-all");
            await blocked.StreamNotifications(default);
            Check(blocked.Response.StatusCode == 401, $"real {label} JWT remains blocked before opening a campus stream");
            await Fails(403, () => service.ActorAsync(principal, false, false, default), $"real {label} JWT remains blocked from complaint staff access");
        }
        var legacy = new ClaimsPrincipal(new ClaimsIdentity([new Claim("FamilyDbId","1"),new Claim("Campus","dc")],"legacy"));
        Check(await Controller(legacy).GetRecent(default) is Microsoft.AspNetCore.Mvc.OkObjectResult, "older staff claim shape without FamilyID remains accepted");
    }
    static JsonElement Json(object value)=>JsonSerializer.SerializeToElement(value);
    static void Check(bool value,string name){if(!value)throw new Exception("FAIL: "+name);Console.WriteLine("PASS: "+name);}
    static async Task Fails(int code,Func<Task> action,string name){try{await action();throw new Exception("Access allowed: "+name);}catch(ComplaintException e)when(e.Status==code){Console.WriteLine("PASS: "+name);}}
}
class ComplaintSink:ICampusNotificationSink
{
    public List<CampusNotificationDto> Calls {get;}=[];
    public ChannelReader<CampusNotificationDto> Subscribe(string campus,CancellationToken ct) {
        var channel = Channel.CreateUnbounded<CampusNotificationDto>(); channel.Writer.Complete(); return channel.Reader;
    }
    public ValueTask PublishAsync(string campus,CampusNotificationDto notification,CancellationToken ct){Calls.Add(notification);return ValueTask.CompletedTask;}
}


