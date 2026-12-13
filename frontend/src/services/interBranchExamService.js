import api from './api'

export const getInterBranchCampuses = async () => {
  const response = await api.get('/api/exam/inter-branch/campuses')
  return Array.isArray(response?.data) ? response.data : []
}

export const getInterBranchExamTypes = async (campuses = []) => {
  const response = await api.get('/api/exam/inter-branch/exam-types', {
    params: { campuses: campuses.join(',') },
  })
  return Array.isArray(response?.data) ? response.data : []
}

export const getInterBranchClasses = async (campus) => {
  const response = await api.get('/api/exam/inter-branch/classes', { params: { campus } })
  return Array.isArray(response?.data) ? response.data : []
}

export const getInterBranchStudents = async (campus, sectionId) => {
  const response = await api.get('/api/exam/inter-branch/students', { params: { campus, sectionId } })
  return Array.isArray(response?.data) ? response.data : []
}

export const getInterBranchSectionResults = async ({
  campus,
  sectionId,
  examTypeIds = [],
  includeDrawing = false,
  includeStemp = false,
}) => {
  const response = await api.get('/api/exam/inter-branch/section-results', {
    params: {
      campus,
      sectionId,
      examTypeIds: examTypeIds.join(','),
      includeDrawing,
      includeStemp,
    },
  })
  return response?.data
}
