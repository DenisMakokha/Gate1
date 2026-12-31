import axios from 'axios';
import { createSessionKeeper } from './session';
import { noteAnswered, noteUnreachable } from './connection';

// Uses relative URL in production (same domain), absolute in development
const API_BASE_URL = import.meta.env.VITE_API_URL || '/api';

export const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Renewing a sign-in goes straight to the server. A refusal there is the
// answer to the renewal, not a reason to renew again.
export const server = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Each call also says whether the server is there (connection.js). A call that ends without
// an answer did not reach it; 502 and 504 are the proxy saying so; 503 is the server, or the
// proxy in its place, asking to come back. Anything else, a refusal included, is an answer.
function noteOutcome(error) {
  const status = error?.response?.status;

  if (!error?.response) noteUnreachable();
  else if (status === 503) noteUnreachable({ maintenance: true });
  else if (status === 502 || status === 504) noteUnreachable();
  else noteAnswered();
}

// What a page catches is the server's answer itself, so that `error.message` and `error.error`
// are what the server said. Its status rides along, out of sight of anything that lists the object.
function refuse(error) {
  const body = error?.response?.data;

  if (body && typeof body === 'object') {
    Object.defineProperty(body, 'status', { value: error.response.status, enumerable: false, configurable: true });

    return Promise.reject(body);
  }

  return Promise.reject(error);
}

const signedOutListeners = new Set();

/**
 * Asks to be told when the server ends the sign-in, with the reason: either
 * `token_unusable` or `account_not_active`. Returns a function that stops it.
 */
export function onSignedOut(listener) {
  signedOutListeners.add(listener);

  return () => signedOutListeners.delete(listener);
}

const session = createSessionKeeper({
  renewRequest: async (token) => {
    const response = await server.post('/auth/refresh', {}, { headers: { Authorization: `Bearer ${token}` } });

    return response.data.authorization;
  },
  onSignedOut: (reason) => signedOutListeners.forEach((listener) => listener(reason)),
});

/** Replaces the sign-in token once it is past half its life. True while a token can be used. */
export const keepSignInFresh = () => session.keepFresh();

const isSignInCall = (url) => /\/auth\/(login|refresh)$/.test(String(url || ''));

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

server.interceptors.response.use(
  (response) => {
    noteAnswered();

    return response;
  },
  (error) => {
    noteOutcome(error);

    return Promise.reject(error);
  },
);

api.interceptors.response.use(
  (response) => {
    noteAnswered();

    return response.data;
  },
  async (error) => {
    noteOutcome(error);
    const config = error.config;
    const isRefused = error.response?.status === 401;

    // A request refused because its token ran out is sent once more, with the
    // renewed token. Signing in and renewing themselves are never retried.
    if (isRefused && !isSignInCall(config?.url) && !config?.gate1Retried) {
      config.gate1Retried = true;

      if (await session.renew()) {
        return api.request(config);
      }
    }

    return refuse(error);
  }
);

export const authService = {
  login: (credentials) => api.post('/auth/login', credentials),
  logout: () => api.post('/auth/logout'),
  me: () => api.get('/auth/me'),
  changePassword: (data) => api.post('/auth/change-password', data),
  forgotPassword: (email) => api.post('/auth/forgot-password', { email }),
  resetPassword: (data) => api.post('/auth/reset-password', data),
};

export const dashboardService = {
  // An editor's own day, for the Home page (everyone reads their own)
  getMyDay: () => api.get('/dashboard/my-day'),
  getTimeAnalytics: (eventId) => api.get('/dashboard/time-analytics', { params: { event_id: eventId } }),
  getIncidents: (eventId, days) => api.get('/dashboard/incidents', { params: { event_id: eventId, days } }),
  getSdCardLifecycle: (eventId) => api.get('/dashboard/sd-card-lifecycle', { params: { event_id: eventId } }),
  getComparative: (eventId) => api.get('/dashboard/comparative', { params: { event_id: eventId } }),
  getPredictive: (eventId) => api.get('/dashboard/predictive', { params: { event_id: eventId } }),
  getAlerts: (eventId) => api.get('/dashboard/alerts', { params: { event_id: eventId } }),
};

export const eventService = {
  getAll: (params) => api.get('/events', { params }),
  getActive: () => api.get('/events/active'),
  getOne: (id) => api.get(`/events/${id}`),
  create: (data) => api.post('/events', data),
  update: (id, data) => api.put(`/events/${id}`, data),
  activate: (id, force = false) => api.post(`/events/${id}/activate`, { force }),
  complete: (id) => api.post(`/events/${id}/complete`),
  getStats: (id) => api.get(`/events/${id}/stats`),
};

export const groupService = {
  getAll: (params) => api.get('/groups', { params }),
  getOne: (id) => api.get(`/groups/${id}`),
  create: (data) => api.post('/groups', data),
  update: (id, data) => api.put(`/groups/${id}`, data),
  getMembers: (id) => api.get(`/groups/${id}/members`),
  addMember: (id, userId) => api.post(`/groups/${id}/members`, { user_id: userId }),
  removeMember: (id, userId) => api.delete(`/groups/${id}/members`, { data: { user_id: userId } }),
};

export const mediaService = {
  search: (params) => api.get('/media/search', { params }),
  getOne: (mediaId) => api.get(`/media/${encodeURIComponent(mediaId)}`),
  getStatus: (mediaId) => api.get(`/media/${mediaId}/status`),
  logPlayback: (mediaId, data) => api.post(`/media/${mediaId}/log-playback`, data),
  getPlaybackSource: (mediaId) => api.get(`/media/${mediaId}/playback-source`),
};

// A link to the clip's file, signed by the server and recorded (docs/upgrade/03-api.md, section 7)
export const clipFileService = {
  downloadUrl: (mediaId) => api.get(`/clips/${encodeURIComponent(mediaId)}/download-url`),
};

export const issueService = {
  getAll: (params) => api.get('/issues', { params }),
  getOne: (issueId) => api.get(`/issues/${issueId}`),
  acknowledge: (issueId) => api.post(`/issues/${issueId}/acknowledge`),
  resolve: (issueId, notes) => api.post(`/issues/${issueId}/resolve`, { resolution_notes: notes }),
  escalate: (issueId, reason) => api.post(`/issues/${issueId}/escalate`, { reason }),
  report: (mediaId, { type, severity, description }) => api.post('/issues/report', { media_id: mediaId, type, severity, description: description || null }),
};

/** The share of the meeting's clips on disks as the Operations page reads it; the Backup page's own service is services/backup.js */
export const backupService = {
  getCoverage: (eventId) => api.get('/backup/coverage', { params: { event_id: eventId } }),
};

export const userService = {
  getAll: (params) => api.get('/users', { params }),
  getOne: (id) => api.get(`/users/${id}`),
  create: (data) => api.post('/users', data),
  update: (id, data) => api.put(`/users/${id}`, data),
  delete: (id) => api.delete(`/users/${id}`),
  toggleStatus: (id) => api.post(`/users/${id}/toggle-status`),
  assignGroups: (id, groupIds) => api.post(`/users/${id}/groups`, { group_ids: groupIds }),
  getRoles: () => api.get('/users/roles'),
  getEditorsStatus: (params) => api.get('/users/editors-status', { params }),
  getEditorMetrics: (userId) => api.get(`/users/editors/${userId}/metrics`),
  // Bulk import and invitations
  bulkImport: (data) => api.post('/users/bulk-import', data),
  downloadTemplate: () => api.get('/users/import-template', { responseType: 'blob' }),
  getInvitations: () => api.get('/users/invitations'),
  createInvitation: (data) => api.post('/users/invitations', data),
  revokeInvitation: (id) => api.delete(`/users/invitations/${id}`),
};

export const auditLogService = {
  getAll: (params) => api.get('/audit-logs', { params }),
  getOne: (id) => api.get(`/audit-logs/${id}`),
  getStats: () => api.get('/audit-logs/stats'),
  getActions: () => api.get('/audit-logs/actions'),
  getEntityTypes: () => api.get('/audit-logs/entity-types'),
};

export const registrationService = {
  /** Whether asking for an account is open on this server, and whether the account waits for approval */
  open: () => api.get('/auth/register'),
  register: (data) => api.post('/auth/register', data),
  registerWithInvitation: (data) => api.post('/auth/register/invitation', data),
  checkInvitation: (token) => api.get(`/auth/invitation/${token}`),
  getPending: (params) => api.get('/registrations/pending', { params }),
  approve: (id, data) => api.post(`/registrations/${id}/approve`, data),
  reject: (id, data) => api.post(`/registrations/${id}/reject`, data),
  suspend: (id, data) => api.post(`/registrations/${id}/suspend`, data),
  reactivate: (id) => api.post(`/registrations/${id}/reactivate`),
};

export const settingsService = {
  getAll: (group) => api.get('/settings', { params: { group } }),
  update: (settings) => api.put('/settings', { settings }),
  getSmtp: () => api.get('/settings/smtp'),
  updateSmtp: (data) => api.put('/settings/smtp', data),
  testSmtp: (email) => api.post('/settings/smtp/test', { email }),
  getGeneral: () => api.get('/settings/general'),
  updateGeneral: (data) => api.put('/settings/general', data),
  // The form an editor fills for a clip (docs/upgrade/02-data-model.md, section 3): six settings, saved together; and what editors typed beyond its lists
  getTagForm: () => api.get('/settings', { params: { group: 'tag_form' } }),
  saveTagForm: (settings) => api.put('/settings', { settings }),
  getTagFormInUse: () => api.get('/settings/tag-form/in-use'),
  // Whether a computer is let in as it asks to join (03, section 2), one setting of the group "devices"
  getDevices: () => api.get('/settings', { params: { group: 'devices' } }),
};

// The computers that run the agent, and which of them may work (03, section 2: devices for the
// administrator). A computer is named by its public id (EDT-…).
export const deviceService = {
  getAll: () => api.get('/agent/devices'),
  approve: (agentId) => api.post(`/agent/devices/${agentId}/approve`),
  revoke: (agentId, data) => api.post(`/agent/devices/${agentId}/revoke`, data),
};

export const cameraService = {
  getAll: (params) => api.get('/cameras', { params }),
  getOne: (id) => api.get(`/cameras/${id}`),
  create: (data) => api.post('/cameras', data),
  update: (id, data) => api.put(`/cameras/${id}`, data),
  delete: (id) => api.delete(`/cameras/${id}`),
  getStats: (params) => api.get('/cameras/stats', { params }),
  bindSdCard: (id, sdCardId) => api.post(`/cameras/${id}/bind-sd`, { sd_card_id: sdCardId }),
  unbindSdCard: (id) => api.post(`/cameras/${id}/unbind-sd`),
};

/** The healing cases (GET /healing-cases): one meeting's cases by standing with the counts whole; a leader records, an administrator confirms (a finding and what was seen) and publishes */
export const healingCaseService = {
  list: (params) => api.get('/healing-cases', { params }),
  getOne: (id) => api.get(`/healing-cases/${id}`),
  create: (data) => api.post('/healing-cases', data),
  update: (id, data) => api.put(`/healing-cases/${id}`, data),
  remove: (id) => api.delete(`/healing-cases/${id}`),
  review: (id, data) => api.post(`/healing-cases/${id}/verify`, data),
  publish: (id) => api.post(`/healing-cases/${id}/publish`),
};

export const exportService = {
  exportMedia: (params) => api.get('/export/media', { params, responseType: 'blob' }),
  exportIssues: (params) => api.get('/export/issues', { params, responseType: 'blob' }),
  exportAuditLogs: (params) => api.get('/export/audit-logs', { params, responseType: 'blob' }),
  exportHealingCases: (params) => api.get('/export/healing-cases', { params, responseType: 'blob' }),
  backupReport: (params) => api.get('/export/backup-report', { params, responseType: 'blob' }),
  editorPerformance: (params) => api.get('/export/editor-performance', { params, responseType: 'blob' }),
};

export const reportsService = {
  index: () => api.get('/reports'),
  dailySummary: (params) => api.get('/reports/daily-summary', { params }),
  eventReport: (eventId) => api.get(`/reports/event/${eventId}`),
};

export const activityFeedService = {
  get: (params) => api.get('/activity-feed', { params }),
};

export const qualityControlService = {
  getOverview: (eventId) => api.get('/quality-control', { params: { event_id: eventId } }),
};

/** The storage forecast (GET /storage): what the meeting brought in, the room on the server and on each disk, what is left to copy, by group and by editor */
export const storageForecastService = {
  report: (eventId) => api.get('/storage', { params: { event_id: eventId } }),
};

export const shiftService = {
  getAll: (params) => api.get('/shifts', { params }),
  create: (data) => api.post('/shifts', data),
  update: (id, data) => api.put(`/shifts/${id}`, data),
  delete: (id) => api.delete(`/shifts/${id}`),
  bulkCreate: (data) => api.post('/shifts/bulk', data),
  myShifts: (params) => api.get('/shifts/my-shifts', { params }),
  todayOverview: (params) => api.get('/shifts/today-overview', { params }),
  checkIn: (shiftId) => api.post(`/shifts/${shiftId}/check-in`),
  checkOut: (shiftId) => api.post(`/shifts/${shiftId}/check-out`),
  createHandoff: (data) => api.post('/shifts/handoff', data),
  getHandoff: (handoffId) => api.get(`/shifts/handoff/${handoffId}`),
  acknowledgeHandoff: (handoffId) => api.post(`/shifts/handoff/${handoffId}/acknowledge`),
};

export default api;
