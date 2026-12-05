import api from './api'

const base = '/api/campus/employee-announcements'
export const getEmployeeAnnouncements = async () => (await api.get(base)).data.data
export const getAnnouncementEmployees = async () => (await api.get(`${base}/employees`)).data.data
export const publishEmployeeAnnouncement = async (payload) => (await api.post(base, payload)).data.data
