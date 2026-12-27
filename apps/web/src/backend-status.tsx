import {useQuery} from '@tanstack/react-query';
import {CircleAlert} from 'lucide-react';
import {apiRevision} from '@formline/shared-types/api-revision.json';

async function readiness({signal}: {signal:AbortSignal}) {
  const response = await fetch('/health',{cache:'no-store',signal});
  if (!response.ok) throw new Error('The gym server is unavailable.');
  const result = await response.json() as {status?:string;api_revision?:number};
  if (result.status !== 'ready') throw new Error('The gym server is unavailable.');
  return (result.api_revision ?? 0) >= apiRevision ? 'ready' : 'outdated';
}

export function BackendStatus({publicPage = false}: {publicPage?:boolean}) {
  const health = useQuery({queryKey:['backend-readiness'],queryFn:readiness,retry:1,staleTime:15_000,refetchInterval:30_000});
  if (!health.error && health.data !== 'outdated') return null;
  return <div className="error-state backend-status" role="status">
    <CircleAlert size={18} aria-hidden="true"/>
    <span>{health.error ? 'The gym server is unavailable. Sign-in and changes need a live connection.' :
      publicPage ? 'Some membership details may be out of date while the gym updates its server.' :
      'This workspace is connected to an older API. Restart it with the current build to use the latest nutrition and workout features.'}</span>
    <button className="button secondary small" disabled={health.isFetching} onClick={() => void health.refetch()}>Check connection</button>
  </div>;
}
