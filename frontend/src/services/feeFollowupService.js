import api from './api'

export const getFeeFollowupStudents = async (params, signal) =>
  (await api.get('/api/fee-followup', { params, signal })).data.data

export const getFeeFollowupHistory = async (target, signal) =>
  (await api.get('/api/fee-followup/history', { params: target, signal })).data.data

export const saveFeeFollowup = async (request) =>
  (await api.post('/api/fee-followup', request)).data.data
