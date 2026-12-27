import { useEffect, useState } from 'react';
import { getConnection, onConnectionChange } from '../services/connection';

/**
 * Whether the server is answering, as the dashboard's own calls have found out, and when it
 * last answered. `reachable` is null until a call has ended one way or the other.
 */
export function useConnection() {
  const [connection, setConnection] = useState(getConnection);

  useEffect(() => onConnectionChange((next) => setConnection(next)), []);

  return connection;
}
