import { useCallback, useEffect, useState } from 'react'
import { BookOpen, Loader2, Pencil, Plus, Save, Trash2, Type, X } from 'lucide-react'
import AcademicLayout from '../../../components/academics/AcademicLayout'
import {
  deleteAcademicSubject,
  getAcademicSubjects,
  updateAcademicSubjectHeadings,
  upsertAcademicSubject,
} from '../../../services/academicCatalogService'
import { headingForKind, isLanguageProfile, kindsForProfile } from '../questions/languageQuestionStructures'

const urduFontFamily =
  '"Jameel Noori Nastaleeq Web", "Jameel Noori Nastaleeq", "Jameel Noori Nastaleeq Regular", "Noto Nastaliq Urdu", serif'

function AcademicSubjectsPage() {
  const [rows, setRows] = useState([])
  const [isLoading, setIsLoading] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [deletingId, setDeletingId] = useState(null)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [error, setError] = useState('')
  const [form, setForm] = useState({ id: '', subjectName: '', isChapterIndependent: false, catalogProfile: 'standard' })
  const [pendingDelete, setPendingDelete] = useState(null)
  const [headingsSubject, setHeadingsSubject] = useState(null)
  const [headingDraft, setHeadingDraft] = useState({})
  const [headingsError, setHeadingsError] = useState('')

  const load = useCallback(async () => {
    setIsLoading(true)
    setError('')
    try {
      const data = await getAcademicSubjects()
      setRows(data)
    } catch (requestError) {
      setError(requestError?.response?.data?.message || 'Unable to load subjects.')
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    const timerId = setTimeout(() => load(), 0)
    return () => clearTimeout(timerId)
  }, [load])

  const onSubmit = async (event) => {
    event.preventDefault()
    setIsSaving(true)
    setError('')
    try {
      await upsertAcademicSubject({
        id: form.id ? Number(form.id) : undefined,
        subjectName: form.subjectName,
        isChapterIndependent: form.isChapterIndependent,
        catalogProfile: form.catalogProfile,
      })
      await load()
      setIsModalOpen(false)
      setForm({ id: '', subjectName: '', isChapterIndependent: false, catalogProfile: 'standard' })
    } catch (requestError) {
      setError(requestError?.response?.data?.message || 'Subject save failed.')
    } finally {
      setIsSaving(false)
    }
  }

  const openCreateModal = () => {
    setError('')
    setForm({ id: '', subjectName: '', isChapterIndependent: false, catalogProfile: 'standard' })
    setIsModalOpen(true)
  }

  const openEditModal = (item) => {
    setError('')
    setForm({ id: String(item.id), subjectName: item.subjectName, isChapterIndependent: item.isChapterIndependent || false, catalogProfile: item.catalogProfile || 'standard' })
    setIsModalOpen(true)
  }

  const closeModal = () => {
    if (isSaving) return
    setIsModalOpen(false)
  }

  const openHeadings = (item) => {
    const draft = {}
    kindsForProfile(item.catalogProfile).forEach((kind) => {
      draft[kind.id] = headingForKind(kind.id, item.catalogHeadingDefaults, item.catalogProfile)
    })
    setHeadingsError('')
    setHeadingDraft(draft)
    setHeadingsSubject(item)
  }

  const onSaveHeadings = async (event) => {
    event.preventDefault()
    if (!headingsSubject) return
    if (Object.values(headingDraft).some((value) => !`${value || ''}`.trim())) {
      setHeadingsError('Enter a heading for each question shape.')
      return
    }
    setIsSaving(true)
    setHeadingsError('')
    try {
      await updateAcademicSubjectHeadings(headingsSubject.id, headingDraft)
      setHeadingsSubject(null)
      await load()
    } catch (requestError) {
      setHeadingsError(requestError?.response?.data?.message || 'Could not save headings.')
    } finally {
      setIsSaving(false)
    }
  }

  const onDelete = async () => {
    if (!pendingDelete) return
    const itemId = pendingDelete.id
    setDeletingId(itemId)
    setError('')
    try {
      await deleteAcademicSubject(itemId)
      setPendingDelete(null)
      await load()
    } catch (requestError) {
      setError(requestError?.response?.data?.message || 'Subject delete failed.')
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <AcademicLayout
      pageTitle="Subjects"
      pageSubtitle="Manage shared academic subjects."
      pageIcon={<BookOpen size={18} />}
      isSingleCardLayout
      pageActions={
        <button type="button" onClick={openCreateModal} className="btn-soft btn-soft-primary">
          <Plus size={16} />
          Add Subject
        </button>
      }
    >
      {error ? (
        <section className="mb-5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </section>
      ) : null}

      <section className="max-h-[65vh] overflow-auto rounded-xl border border-slate-200">
        <table className="w-full min-w-[520px] border-collapse text-[13px] leading-snug md:min-w-[640px]">
          <thead className="sticky top-0 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="border border-slate-200 px-2 py-2 font-semibold md:px-3 md:py-2">Sr #</th>
              <th className="border border-slate-200 px-2 py-2 font-semibold md:px-3 md:py-2">
                Subject Name
              </th>
              <th className="border border-slate-200 px-2 py-2 text-right font-semibold md:px-3 md:py-2">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={3} className="border border-slate-200 px-2 py-12 md:px-4">
                  <div className="flex items-center justify-center gap-2 text-slate-500">
                    <Loader2 size={18} className="animate-spin text-[#405189]" />
                    <span>Loading subjects...</span>
                  </div>
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td
                  colSpan={3}
                  className="border border-slate-200 px-2 py-10 text-center text-slate-500 md:px-4"
                >
                  No subjects found.
                </td>
              </tr>
            ) : (
              rows.map((item, index) => (
                <tr key={item.id} className="hover:bg-slate-50/70">
                  <td className="border border-slate-200 px-2 py-1.5 font-medium text-slate-700 md:px-3 md:py-1.5">
                    {index + 1}
                  </td>
                  <td className="border border-slate-200 px-2 py-1.5 text-slate-700 md:px-3 md:py-1.5">
                    {item.subjectName}
                    {item.isChapterIndependent ? <span className="ml-2 text-xs text-slate-500">Shared bank</span> : null}
                  </td>
                  <td className="border border-slate-200 px-2 py-1.5 md:px-3 md:py-1.5">
                    <div className="flex justify-end">
                      <div className="action-group">
                        {isLanguageProfile(item.catalogProfile) ? (
                          <button
                            type="button"
                            onClick={() => openHeadings(item)}
                            className="action-link"
                          >
                            <Type size={14} />
                            <span className="hidden sm:inline">Headings</span>
                          </button>
                        ) : null}
                        {item.isSystem ? (
                          isLanguageProfile(item.catalogProfile) ? null : (
                            <span className="text-xs text-slate-400">Built in</span>
                          )
                        ) : (
                        <>
                        <button
                          type="button"
                          onClick={() => openEditModal(item)}
                          className="action-link action-link-success"
                        >
                          <Pencil size={14} />
                          <span className="hidden sm:inline">Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDelete({ id: item.id, subjectName: item.subjectName })}
                          disabled={deletingId === item.id}
                          className="action-link action-link-danger"
                        >
                          {deletingId === item.id ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : (
                            <Trash2 size={14} />
                          )}
                          <span className="hidden sm:inline">Delete</span>
                        </button>
                        </>
                        )}
                      </div>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      <div
        className={`fixed inset-0 z-[80] flex items-center justify-center p-4 transition-all duration-300 ${
          isModalOpen
            ? 'pointer-events-auto bg-slate-900/40 opacity-100 backdrop-blur-sm'
            : 'pointer-events-none bg-slate-900/0 opacity-0 backdrop-blur-0'
        }`}
      >
        <div
          className={`w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl transition-all duration-300 ${
            isModalOpen ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-3 scale-95 opacity-0'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold text-slate-800">
                {form.id ? 'Edit Subject' : 'Add New Subject'}
              </h3>
              <p className="mt-1 text-sm text-slate-500">Enter subject details below.</p>
            </div>
            <button
              type="button"
              onClick={closeModal}
              disabled={isSaving}
              className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <X size={18} />
            </button>
          </div>

          <form onSubmit={onSubmit} className="mt-4 space-y-3">
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                Subject Name
              </label>
              <input
                value={form.subjectName}
                onChange={(event) =>
                  setForm((previous) => ({ ...previous, subjectName: event.target.value }))
                }
                placeholder="Enter subject name"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none ring-0 transition focus:border-[#405189] focus:ring-2 focus:ring-indigo-100"
                required
              />
            </div>
            <label className="grid gap-1 text-sm">
              <span>Catalog organization</span>
              <select className="rounded-lg border border-slate-300 px-3 py-2" value={String(form.isChapterIndependent)}
                onChange={(event) => setForm((previous) => ({ ...previous, isChapterIndependent: event.target.value === 'true' }))}>
                <option value="false">By chapter</option><option value="true">Shared bank without chapters</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              <span>Question formats</span>
              <select className="rounded-lg border border-slate-300 px-3 py-2" value={form.catalogProfile}
                onChange={(event) => setForm((previous) => ({ ...previous, catalogProfile: event.target.value }))}>
                <option value="standard">Standard (MCQ / SAQ / LAQ / Numerical)</option>
                <option value="language">Language and writing</option>
                <option value="english">English textbook</option><option value="urdu">Urdu textbook</option>
              </select>
              <span className="text-xs text-slate-500">Organization and formats are fixed once content or papers exist.</span>
            </label>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={closeModal}
                disabled={isSaving}
                className="btn-soft btn-soft-primary"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="btn-soft btn-soft-success"
              >
                {isSaving ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : form.id ? (
                  <Pencil size={16} />
                ) : (
                  <Save size={16} />
                )}
                {isSaving ? 'Saving...' : form.id ? 'Update Subject' : 'Save Subject'}
              </button>
            </div>
          </form>
        </div>
      </div>

      {headingsSubject ? (
        <div className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-900/40 p-4">
          <form
            onSubmit={onSaveHeadings}
            className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-2xl bg-white shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div>
                <h3 className="text-lg font-semibold text-slate-800">{headingsSubject.subjectName} headings</h3>
                <p className="mt-1 text-sm text-slate-500">These lines fill in when a new question of that shape is added. You can still change them on the question.</p>
              </div>
              <button
                type="button"
                onClick={() => setHeadingsSubject(null)}
                disabled={isSaving}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>
            <div className="grid gap-3 overflow-y-auto px-5 py-4">
              {headingsError ? (
                <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{headingsError}</p>
              ) : null}
              {kindsForProfile(headingsSubject.catalogProfile).map((kind) => {
                const isUrdu = headingsSubject.catalogProfile === 'urdu'
                return (
                  <label key={kind.id} className="grid gap-1 text-sm text-slate-700">
                    <span className="font-medium">{kind.label}</span>
                    <textarea
                      value={headingDraft[kind.id] || ''}
                      onChange={(event) =>
                        setHeadingDraft((previous) => ({ ...previous, [kind.id]: event.target.value }))
                      }
                      dir={isUrdu ? 'rtl' : 'ltr'}
                      style={isUrdu ? { fontFamily: urduFontFamily, lineHeight: 1.8 } : undefined}
                      className="min-h-16 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </label>
                )
              })}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
              <button type="button" onClick={() => setHeadingsSubject(null)} disabled={isSaving} className="btn-soft btn-soft-primary">
                Cancel
              </button>
              <button type="submit" disabled={isSaving} className="btn-soft btn-soft-success">
                {isSaving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                Save headings
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {pendingDelete ? (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <h3 className="text-lg font-semibold text-slate-800">Delete subject?</h3>
            <p className="mt-2 text-sm text-slate-600">
              <span className="font-medium text-slate-800">{pendingDelete.subjectName}</span> will be removed. This cannot be undone.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                disabled={Boolean(deletingId)}
                className="btn-soft btn-soft-primary"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void onDelete()}
                disabled={Boolean(deletingId)}
                className="btn-soft btn-soft-danger"
              >
                {deletingId ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}
                Delete
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </AcademicLayout>
  )
}

export default AcademicSubjectsPage
