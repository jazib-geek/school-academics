using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;
using School.Application.Services;
using School.Infrastructure.Data;
using School.Infrastructure.Entities;

internal static class PortalChecks
{
    public static async Task RunAsync()
    {
        await using var connection = new SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlite(connection).Options);
        // Only the portal's tables, with all mapped columns; no SQL Server defaults or external database.
        Type[] types = [typeof(StudentFamilyDetail),typeof(Student),typeof(Section),typeof(Class),typeof(SubjectMaster),
            typeof(CampusDateSheet),typeof(CampusDateSheetClass),typeof(CampusDateSheetDay),typeof(CampusDateSheetEntry),
            typeof(NewsAndEvent),typeof(ClassDiary),typeof(StudentLeaveApplication),typeof(ParentComplaintSetting),typeof(ParentComplaint),typeof(ParentComplaintEvent)];
        foreach(var type in types)
        {
            var entity=db.Model.FindEntityType(type)!;
            var table=StoreObjectIdentifier.Table(entity.GetTableName()!,entity.GetSchema());
            var key=entity.FindPrimaryKey()!.Properties.Single();
            var columns=entity.GetProperties().Select(p=>{
                var clr=Nullable.GetUnderlyingType(p.ClrType) ?? p.ClrType;
                var sqlType=clr==typeof(int)||clr==typeof(long)||clr==typeof(byte)||clr==typeof(bool)?"INTEGER":"TEXT";
                var defaultValue = p.IsNullable || p == key ? "" : sqlType == "INTEGER" ? " DEFAULT 0"
                    : clr == typeof(DateTime) ? " DEFAULT '2000-01-01T00:00:00'" : clr == typeof(DateOnly) ? " DEFAULT '2000-01-01'" : " DEFAULT ''";
                return $"\"{p.GetColumnName(table)}\" {sqlType}{(p==key?" PRIMARY KEY":"")}{defaultValue}";
            });
            await db.Database.ExecuteSqlRawAsync($"CREATE TABLE \"{table.Name}\" ({string.Join(",",columns)})");
        }
        await db.Database.ExecuteSqlRawAsync("""
            INSERT INTO tblStudentFamilyDetail(ID,FamilyID,IsActive,Password,FatherName) VALUES(1,101,1,'current-password','Parent One'),(2,202,1,'other-password','Parent Two');
            INSERT INTO tblSection(ID,Class_ID,ClassName) VALUES(11,10,'Class Ten'),(22,20,'Class Twenty');
            INSERT INTO tblStudent(Reg_Id,Family_Code,IsActive,ClassCompositeID,FullName) VALUES(1,101,1,11,'Child One'),(2,202,1,22,'Child Two');
            """);
        var portal=new ParentPortalService(db,new CampusDateSheetService(db));
        var profile=await portal.ProfileAsync(1,101,default);
        Check(profile.Students.Count==1 && profile.Students[0].RegId==1 && profile.Token=="","profile contains current family children only and no issued token");
        await Denied(()=>portal.ProfileAsync(1,202,default),"mismatched family claims rejected");
        await Denied(()=>portal.DateSheetsAsync(1,101,2,default),"other family's date sheet rejected");
        db.AddRange(new CampusDateSheet{ID=1,Name="Active",IsActive=true,StartDate=new(2026,12,20),EndDate=new(2026,12,21),CreatedAtUtc=DateTime.UtcNow},
            new CampusDateSheet{ID=2,Name="Inactive",IsActive=false,StartDate=new(2026,12,20),EndDate=new(2026,12,21),CreatedAtUtc=DateTime.UtcNow});
        db.AddRange(new CampusDateSheetClass{ID=1,DateSheetID=1,ClassID=10},new CampusDateSheetClass{ID=2,DateSheetID=1,ClassID=20},new CampusDateSheetClass{ID=3,DateSheetID=2,ClassID=10});
        db.AddRange(new CampusDateSheetEntry{ID=1,DateSheetID=1,ClassID=10,ExamDate=new(2026,12,20),EntryType=1,DisplayText="Math",CreatedAtUtc=DateTime.UtcNow},
            new CampusDateSheetEntry{ID=2,DateSheetID=1,ClassID=20,ExamDate=new(2026,12,20),EntryType=1,DisplayText="Science",CreatedAtUtc=DateTime.UtcNow});
        await db.SaveChangesAsync();db.ChangeTracker.Clear();
        var sheets=await portal.DateSheetsAsync(1,101,1,default);
        Check(sheets.Count==1 && sheets[0].Classes.All(c=>c.ClassID==10) && sheets[0].Entries.Single().CellLabel=="Math","date sheets exclude inactive sheets and other classes");
        db.AddRange(new NewsAndEvent{ID=1,Title="Published",IsActive=true,ShowOnHome=true,Date=DateTime.Today},new NewsAndEvent{ID=2,Title="Hidden",IsActive=true,ShowOnHome=false});
        db.AddRange(new ClassDiary{ID=1,ClassID=10,Date=new(2026,12,17),ImgURL="page"},new ClassDiary{ID=2,ClassID=20,Date=new(2026,12,17),ImgURL="other"});
        db.AddRange(new StudentLeaveApplication{Id=1,StudentId=1,FamilyId=101,LeaveDate=new(2026,12,17),ReasonCode="sick",Status="approved",SubmittedAtPkt=DateTime.Today,ReviewedAtPkt=DateTime.Now},
            new StudentLeaveApplication{Id=2,StudentId=2,FamilyId=202,LeaveDate=new(2026,12,17),ReasonCode="sick",Status="rejected",SubmittedAtPkt=DateTime.Today,ReviewedAtPkt=DateTime.Now});
        await db.SaveChangesAsync();db.ChangeTracker.Clear();
        var inbox=await portal.InboxAsync(1,101,default);
        Check(inbox.Count==3 && inbox.Single(n=>n.Type=="diary").StudentId==1 && inbox.Single(n=>n.Type=="leave").LeaveId==1,"inbox includes only visible news and this family's diary/decisions");
        try {await portal.ChangePasswordAsync(1,101,new(){CurrentPassword="wrong",NewPassword="new-password"},default);throw new Exception("wrong password accepted");}
        catch(ArgumentException){Console.WriteLine("PASS: password change requires current password");}
        await portal.ChangePasswordAsync(1,101,new(){CurrentPassword="current-password",NewPassword="new-password"},default);
        Check(await db.StudentFamilyDetails.AnyAsync(f=>f.ID==1 && f.Password=="new-password") && await db.StudentFamilyDetails.AnyAsync(f=>f.ID==2 && f.Password=="other-password"),"password change affects signed-in family only");
    }
    static void Check(bool ok,string name){if(!ok)throw new Exception(name);Console.WriteLine("PASS: "+name);}
    static async Task Denied(Func<Task> action,string name){try{await action();throw new Exception("Access was allowed");}catch(UnauthorizedAccessException){Console.WriteLine("PASS: "+name);}}
}
