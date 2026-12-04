import api from './api'

export const getSubjects = async () => {
  const response = await api.get('/api/subject')
  return response?.data?.data || []
}

export const getClassSubjects = async () => {
  const response = await api.get('/api/subject/classwise')
  return response?.data?.data || []
}

export const saveClassSubjects = async (classId, subjectIds) => {
  const response = await api.post('/api/subject/classwise', { classId, subjectIds })
  return response?.data
}
