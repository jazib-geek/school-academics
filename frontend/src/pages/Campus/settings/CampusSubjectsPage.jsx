import { BookMarked } from 'lucide-react'
import NamedLookupCrudPage from './NamedLookupCrudPage.jsx'
import {
  createSubject,
  deleteSubject,
  getSubjects,
  setSubjectStatus,
  updateSubject,
} from '../../../services/campusSettingsService'
import { INTEGER_INPUT_ATTRS, readIntegerInput } from '../../../utils/numericInput.js'

const formatCharges = (value) => {
  if (value == null || value === '') return '—'
  const amount = Number(value)
  if (!Number.isFinite(amount)) return '—'
  return amount.toLocaleString('en-PK', { maximumFractionDigits: 0 })
}

export default function CampusSubjectsPage() {
  return (
    <NamedLookupCrudPage
      title="Subjects"
      subtitle="Subject list used for class assignment and exams."
      icon={BookMarked}
      nameLabel="Subject name"
      managePermission="subject_def"
      loadRows={getSubjects}
      createRow={createSubject}
      updateRow={updateSubject}
      setStatus={setSubjectStatus}
      deleteRow={deleteSubject}
      emptyForm={{ name: '', shortName: '', groupName: '', charges: '', isActive: true }}
      mapFormFromRow={(row) => ({
        name: row.name || '',
        shortName: row.shortName || '',
        groupName: row.groupName || '',
        charges: row.charges == null ? '' : String(row.charges),
        isActive: row.isActive ?? true,
      })}
      buildPayload={(form) => ({
        name: form.name.trim(),
        shortName: form.shortName?.trim() || null,
        groupName: form.groupName?.trim() || null,
        charges: form.charges === '' ? null : Number(form.charges),
        isActive: Boolean(form.isActive),
      })}
      extraColumns={[
        { key: 'short', label: 'Short', render: (row) => row.shortName || '—' },
        { key: 'group', label: 'Group', render: (row) => row.groupName || '—' },
        { key: 'charges', label: 'Charges', render: (row) => formatCharges(row.charges) },
      ]}
      renderExtraFields={(form, setForm, inputClass) => (
        <>
          <label className="block text-xs font-semibold uppercase text-slate-500">
            Short name
            <input
              className={`${inputClass} mt-1`}
              value={form.shortName || ''}
              onChange={(e) => setForm((c) => ({ ...c, shortName: e.target.value }))}
            />
          </label>
          <label className="block text-xs font-semibold uppercase text-slate-500">
            Group
            <input
              className={`${inputClass} mt-1`}
              value={form.groupName || ''}
              onChange={(e) => setForm((c) => ({ ...c, groupName: e.target.value }))}
            />
          </label>
          <label className="block text-xs font-semibold uppercase text-slate-500">
            Charges
            <input
              {...INTEGER_INPUT_ATTRS}
              className={`${inputClass} mt-1`}
              value={form.charges}
              onChange={(e) => setForm((c) => ({ ...c, charges: readIntegerInput(e) }))}
            />
          </label>
        </>
      )}
    />
  )
}
