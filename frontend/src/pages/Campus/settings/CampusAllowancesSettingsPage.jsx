import { Navigate } from 'react-router-dom'

/** Tea allowance and sandwich deduction moved to Institute Settings → Salary. */
function CampusAllowancesSettingsPage() {
  return <Navigate to="/campus/settings/profile?section=salary" replace />
}

export default CampusAllowancesSettingsPage
