import {useState} from 'react';
import type {FormEvent} from 'react';
import {CalendarDays, Check, ClipboardList, X} from 'lucide-react';
import type {Member, MembershipRequest, MembershipRequests} from '@formline/shared-types';
import {api} from './state';
import {useAction} from './page-tools';
import {dateText, Dialog, Empty, ErrorState, Loading, money, Panel, Status, useData} from './ui';
import {PaginatedList} from './pagination';

type Branch = {id: string; name: string};

export default function RequestInbox({branches, timezone}: {branches: Branch[]; timezone: string}) {
  const query = useData<MembershipRequests>('/membership-requests', 8000);
  const [filter, setFilter] = useState<'pending' | 'history'>('pending');
  const [decision, setDecision] = useState<{request: MembershipRequest; action: 'approve' | 'reject'}>();
  const pending = query.data?.items.filter(row => row.checkout_status === 'pending' || row.checkout_status === 'approving') ?? [];
  const history = query.data?.items.filter(row => row.checkout_status === 'approved' || row.checkout_status === 'rejected') ?? [];
  const items = filter === 'pending' ? pending : history;

  return <Panel title="Membership requests" caption={pending.length === 1 ? '1 request to review' : pending.length + ' requests to review'}
    className="membership-inbox" action={<div className="segments" aria-label="Membership request view">
      <button type="button" aria-pressed={filter === 'pending'} onClick={() => setFilter('pending')}>To review</button>
      <button type="button" aria-pressed={filter === 'history'} onClick={() => setFilter('history')}>History</button>
    </div>}>
    {query.isLoading && <Loading/>}
    {query.error && <ErrorState error={query.error} retry={() => query.refetch()}/>}
    {query.data && (items.length ? <PaginatedList key={filter} items={items} label="Membership requests" pageSize={6}>
      {rows => <div className="inbox-list">{rows.map(row => <article className="inbox-card" key={row.id}>
        <div className="inbox-card-title"><span className="metric-icon lilac"><ClipboardList size={17}/></span>
          <div><h3>{row.membership ? <a className="profile-link" href={'#members?member='+encodeURIComponent(row.membership.member_id)}>
            {row.name}</a> : row.name}</h3><p>{row.contact}</p></div><Status>{row.checkout_status}</Status>
        </div>
        <dl>
          <div><dt>Plan</dt><dd>{row.plan_name}</dd></div>
          <div><dt>Quoted total</dt><dd>{money(row.price_minor, row.currency)}</dd></div>
          <div><dt>Location</dt><dd>{branches.find(branch => branch.id === row.branch_id)?.name ?? row.branch_id}</dd></div>
          <div><dt>Requested</dt><dd>{dateText(row.created_at, timezone)}</dd></div>
          {row.membership && <>
            <div><dt>Starts</dt><dd>{dateText(row.membership.starts_on)}</dd></div>
            <div><dt>Ends</dt><dd>{dateText(row.membership.ends_on)}</dd></div>
          </>}
        </dl>
        {row.membership && <div className="inbox-card-actions">
          <Status>{row.membership.status}</Status>
          {row.membership.status === 'active' && <span>{row.membership.remaining_days ? row.membership.remaining_days + ' days left' : 'Last day today'}</span>}
          <a className="text-link" href={'#memberships?member=' + row.membership.member_id}>View membership</a>
        </div>}
        {row.decision_reason && <p>{row.decision_reason}</p>}
        {(row.checkout_status === 'pending' || row.checkout_status === 'approving') && <div className="inbox-card-actions">
          <button className="button primary small" onClick={() => setDecision({request:row,action:'approve'})}>
            <Check size={16}/>{row.checkout_status === 'approving' ? 'Resume approval' : 'Approve'}
          </button>
          {row.checkout_status === 'pending' && <button className="button secondary small" onClick={() => setDecision({request:row,action:'reject'})}><X size={16}/>Reject</button>}
        </div>}
      </article>)}</div>}</PaginatedList> : <Empty title={filter === 'pending' ? 'No membership requests to review' : 'No completed decisions yet'}/>)}
    {decision && query.data && <DecisionDialog key={decision.request.id + decision.action} {...decision} today={query.data.today}
      close={() => setDecision(undefined)}/>}
  </Panel>;
}

function DecisionDialog({request, action, today, close}: {
  request: MembershipRequest; action: 'approve' | 'reject'; today: string; close: () => void;
}) {
  const decision = useAction();
  const [search, setSearch] = useState(request.contact);
  const approval = request.checkout_status === 'approving' ? request.approval : undefined;
  const members = useData<{items: Member[]; total: number}>(action === 'approve' && !approval
    ? '/members?branch=' + encodeURIComponent(request.branch_id) + '&q=' + encodeURIComponent(search.trim().slice(0,100)) : null);
  const options = members.data?.items.filter(member => member.status === 'active' || member.status === 'trial') ?? [];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const member = approval?.member_id ?? String(fields.get('member_id') ?? '');
    const saved = await decision.run(() => api.post('/membership-requests/' + encodeURIComponent(request.id) + '/decision',
      action === 'approve'
        ? {action, starts_on: approval?.starts_on ?? fields.get('starts_on'), member_id: member && member !== request.id ? member : undefined}
        : {action, reason: String(fields.get('reason') ?? '').trim()}), action === 'approve' ? 'Membership approved' : 'Request rejected');
    if (saved) close();
  }

  return <Dialog title={action === 'approve' ? 'Approve membership' : 'Reject membership request'} onClose={close}>
    <form className="dialog-form" onSubmit={submit}>
      <p><strong>{request.name}</strong> · {request.plan_name} · {money(request.price_minor, request.currency)}</p>
      {action === 'approve' ? <>
        {approval ? <p>Resume approval with the selected start date, {dateText(approval.starts_on)}.</p> : <>
          <label>Membership start date<input type="date" name="starts_on" defaultValue={today} min={today} required/></label>
          <label>Find an existing member<input type="search" value={search} onChange={event => setSearch(event.target.value)}/></label>
          <label>Member<select name="member_id" defaultValue="">
            <option value="">Create member from request</option>
            {options.map(member => <option value={member.id} key={member.id}>{member.name} · {member.email || member.phone || member.id}</option>)}
          </select></label>
          {members.isLoading && <Loading/>}
          {members.error && <ErrorState error={members.error} retry={() => members.refetch()}/>}
        </>}
        <p className="quiet">The membership starts on the selected date. Its end date follows the plan duration.</p>
      </> : <label>Reason (optional)<textarea rows={3} name="reason" maxLength={300}/></label>}
      {decision.feedback}
      <div className="dialog-actions"><button type="button" className="button secondary" onClick={close}>Cancel</button>
        <button className={'button ' + (action === 'approve' ? 'primary' : 'danger')} disabled={decision.waiting}>
          {action === 'approve' ? <CalendarDays size={16}/> : <X size={16}/>}
          {action === 'approve' ? 'Approve and schedule' : 'Reject request'}
        </button></div>
    </form>
  </Dialog>;
}
