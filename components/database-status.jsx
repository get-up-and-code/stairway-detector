'use client';
import {useEffect, useState} from 'react';
export default function DatabaseStatus() {
  const [status, setStatus] = useState(null), [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/database', {signal: controller.signal}).then(async response => {
      const value = await response.json();
      if (!response.ok) throw new Error(value.error);
      setStatus(value);
    }).catch(error => {if (!controller.signal.aborted) setError(error.message);});
    return () => controller.abort();
  }, []);
  const versions = status?.tables?.find(t => t.name === 'stairway_portfolio_versions')?.rows;
  return <section className="panel"><div className="panel-heading"><h2>Database connection</h2><span>{error?'CONNECTION UNAVAILABLE':!status?'CHECKING':status.connected?'POSTGRES CONNECTED':'NOT CONFIGURED'}</span></div>
    {error&&<p className="data-message" role="alert">{error}</p>}
    <p>Active execution storage: <b>{status?.currentExecutionStorage??'Checking'}</b>. {status?.currentExecutionStorage==='postgres'?'Postgres stores the strategy, research data and execution journal.':'SQLite is selected for this local server.'}</p>
    {status?.connected&&<><p>{status.tables.filter(t => t.rows!==null).length} of {status.tables.length} Stairway tables present. {versions??0} frozen strategy versions saved in Postgres.</p><p>Shared Intrinziq earnings calendar: {status.sharedEarnings.present?'available for reading':'not found'}. Last successful refresh: {status.sharedEarnings.latestSuccessfulRefresh?.observed_at??'none'}.</p><p>Stairway owns only tables prefixed with <b>stairway_</b>. Intrinziq broker execution is separate.</p></>}
    {status&&!status.configured&&<p className="forward-note">Configure the server-only database connection before the hosting cutover.</p>}
  </section>;
}
