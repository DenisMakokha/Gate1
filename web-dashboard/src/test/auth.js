import { AxiosError } from 'axios';
import { api, server } from '../services/api';

export function answer(status, data) {
  return { status, data };
}

/**
 * Stands in for the server: answers each call from its address, and keeps a
 * record of the addresses asked.
 */
export function fakeServer(answerFor) {
  const calls = [];

  const adapter = async (config) => {
    calls.push(config.url);
    const { status, data } = answerFor(config.url, config.headers?.Authorization);
    const response = { status, data, statusText: '', headers: {}, config };

    if (status >= 400) {
      throw new AxiosError(`Request failed with status code ${status}`, String(status), config, {}, response);
    }

    return response;
  };

  return { adapter, calls };
}

const unreachable = async (config) => {
  throw new AxiosError('Network Error', 'ERR_NETWORK', config);
};

/**
 * A visit that ended with the person signed in, as the dashboard finds it when
 * it opens: the sign-in is saved, and the server confirms who they are.
 * Everything else answers with an empty body.
 */
export function signedInAs(user, { answered } = {}) {
  localStorage.clear();
  localStorage.setItem('token', 'stored');
  localStorage.setItem('user', JSON.stringify(user));

  const mine = fakeServer((url) => (url === '/auth/me'
    ? answer(200, { user })
    : answered ? answered(url) : answer(200, url === '/events/active' ? { event: null } : {})));
  api.defaults.adapter = mine.adapter;
  server.defaults.adapter = unreachable;

  return mine;
}
