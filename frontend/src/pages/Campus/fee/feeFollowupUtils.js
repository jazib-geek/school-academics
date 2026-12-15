export const FOLLOWUP_OUTCOMES = ['Contacted', 'No answer', 'Payment promised', 'Financial difficulty', 'Disputed balance', 'Resolved', 'Other']

export function pakistanToday() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  return ['year', 'month', 'day'].map((type) => parts.find((p) => p.type === type).value).join('-')
}

export const studentBalance = (row, feeType = 'tuition') => Number((feeType === 'funds' ? row.fundsBalance : row.tuitionBalance) || 0)

export function groupFeeFollowups(rows, feeType = 'tuition') {
  const groups = new Map()
  for (const row of rows) {
    const key = row.familyId > 0 ? `family-${row.familyId}` : `student-${row.studentId}`
    if (!groups.has(key)) groups.set(key, { key, familyId: row.familyId, fatherName: row.fatherName, fatherMobile: row.fatherMobile, motherPhone: row.motherPhone, members: [], balance: 0, lastFamilyFollowup: row.lastFamilyFollowup })
    const group = groups.get(key)
    group.members.push(row)
    group.balance += studentBalance(row, feeType)
  }
  return [...groups.values()].sort((a, b) => b.balance - a.balance)
}

export function latestFollowups(group) {
  return [group.lastFamilyFollowup, ...group.members.map((s) => s.lastStudentFollowup)].filter(Boolean)
}

export function matchesFollowupFilter(group, filter, today) {
  const latest = latestFollowups(group)
  if (filter === 'never') return latest.length === 0
  if (filter === 'due') return latest.some((f) => f.commitmentDate && f.commitmentDate <= today)
  if (filter === 'overdue') return latest.some((f) => f.commitmentDate && f.commitmentDate < today)
  if (filter === 'upcoming') return latest.some((f) => f.commitmentDate && f.commitmentDate > today)
  return true
}
