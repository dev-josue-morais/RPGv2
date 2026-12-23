export const healthRoute = '/api/health';

export interface HealthResponse {
  status: 'ok';
  service: 'mestre-de-bolso-api';
}
