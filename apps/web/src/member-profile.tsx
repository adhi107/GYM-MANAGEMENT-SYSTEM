import {useEffect, useState} from 'react';
import {ArrowDownToLine, ArrowLeft, CalendarDays, Plus} from 'lucide-react';
import type {Identity, MemberProfile as MemberDetails, Membership, Payment} from '@formline/shared-types';
import {AttendanceRows} from './dashboards';
import type {Open} from './page-tools';
import {useAction} from './page-tools';
import {api, download} from './state';
import {Avatar, dateText, Empty, ErrorState, Loading, minutes, money, Panel, Status, useData} from './ui';

const pageSize = 15;
const ranges = [{days:7,label:'7 days'}, {days:30,label:'30 days'}, {days:90,label:'90 days'}, {days:0,label:'All time'}];

export function MemberProfile({id, identity, open}: {id:string;identity:Identity;open:Open}) {
  const [days, setDays] = useState(30);
  const [page, setPage] = useState(0);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [morePayments, setMorePayments] = useState(false);
  const route = '/profile/members/' + encodeURIComponent(id) + '?days=' + days + '&offset=' + page * pageSize + '&limit=' + pageSize;
  const query = useData<MemberDetails>(route,undefined,true);
  const action = useAction();
  const currency = identity.tenant?.currency;
  const timezone = identity.tenant?.timezone;
  const coach = ['trainer','coach','nutrition'].includes(identity.user.role);
  const can = (feature:string) => identity.features.includes(feature) && identity.permissions.includes(feature);
  useEffect(() => {window.scrollTo(0, 0);}, [id]);

  const back = <a className="text-link profile-back" href="#members"><ArrowLeft size={16}/>Back to members</a>;
  if (!query.data) return <>{back}{query.error
    ? <ErrorState error={query.error} retry={() => query.refetch()}/>
    : <Loading/>}</>;

  const {member, branch_name, trainer_name} = query.data;
  const memberships = can('memberships') ? query.data.memberships : undefined;
  const attendance = can('attendance') ? query.data.attendance : undefined;
  const fees = can('finance') ? query.data.fees : undefined;
  const current = memberships?.find(term => term.status === 'active' || term.status === 'frozen');
  const next = memberships?.filter(term => term.status === 'scheduled').at(-1);
  const highlighted = current ?? next;
  const payments = fees ? (morePayments ? fees.payments : fees.payments.slice(0, 8)) : [];
  const formatDate = (date:string) => dateText(date, timezone, true);

  return <>
    {back}
    <section className="panel profile-identity" aria-labelledby="profile-name">
      <div className="profile-identity-top">
        <div className="person profile-person"><Avatar name={member.name} size={55}/>
          <div><h1 id="profile-name">{member.name}</h1><Status>{member.status}</Status></div>
        </div>
        <div className="page-actions">
          {!coach && <button className="button secondary" onClick={() => open('edit-member:' + id)}>Edit profile</button>}
          {can('progress') && member.progress_consent && <a className="button secondary" href={'#progress?member=' + encodeURIComponent(id)}>Progress</a>}
        </div>
      </div>
      <dl className="profile-facts">
        <div><dt>Phone</dt><dd>{member.phone ? <a href={'tel:' + member.phone}>{member.phone}</a> : '—'}</dd></div>
        <div><dt>Email</dt><dd>{member.email ? <a href={'mailto:' + member.email}>{member.email}</a> : '—'}</dd></div>
        <div><dt>Joined</dt><dd>{formatDate(member.joined_on)}</dd></div>
        <div><dt>Branch</dt><dd>{branch_name ?? member.branch_id}</dd></div>
        <div><dt>Trainer</dt><dd>{trainer_name ?? 'Unassigned'}</dd></div>
        <div><dt>Member ID</dt><dd>{member.id}</dd></div>
        {member.baseline_kg != null && <div><dt>Joining weight</dt><dd>{member.baseline_kg} kg</dd></div>}
        {member.goal && <div className="profile-goal"><dt>Fitness goal</dt><dd>{member.goal}</dd></div>}
      </dl>
    </section>

    {action.feedback}
    {query.error && <ErrorState error={query.error} retry={() => query.refetch()}/>}
    {memberships && <Panel title="Membership" action={!coach && <button className="button secondary" onClick={() =>
      open('membership:' + id)}><Plus size={16}/>Assign membership</button>}>
      {highlighted ? <MembershipRecord term={highlighted} currency={currency}/>
        : <Empty title="No active or scheduled membership"/>}
      {(next && current) && <MembershipRecord term={next} currency={currency}/>}
      {memberships.some(term => term.id !== current?.id && term.id !== next?.id) && <details className="profile-membership-history">
        <summary>Membership history</summary>
        {memberships.filter(term => term.id !== current?.id && term.id !== next?.id).map(term => <MembershipRecord
          key={term.id} term={term} currency={currency}/>)}
      </details>}
    </Panel>}

    {fees && <Panel title="Fees and payments" action={<button className="button secondary" onClick={() =>
      open('payment:' + id)}><Plus size={16}/>Record payment</button>}>
      {!!fees.payments.length && <dl className="profile-summary">
        <div><dt>Total paid</dt><dd>{Object.entries(fees.totals).map(([code, amount]) => money(amount, code)).join(' · ')}</dd></div>
        <div><dt>Last payment</dt><dd>{formatDate(fees.payments[0].created_at)}</dd></div>
        <div><dt>Recorded payments</dt><dd>{fees.payments.length}</dd></div>
      </dl>}
      {payments.length ? payments.map(payment => <PaymentRecord key={payment.id} payment={payment} timezone={timezone}
        disabled={action.waiting} receipt={() => void action.run(async () => {
          download(await api.blob('/finance/payments/' + encodeURIComponent(payment.id) + '/invoice'), 'receipt.pdf');
        }, '')}/>) : <Empty title="No payments recorded"/>}
      {fees.payments.length > 8 && <div className="panel-foot"><button className="text-link" onClick={() => setMorePayments(!morePayments)}>
        {morePayments ? 'Show recent payments' : 'Show all payments'}
      </button></div>}
    </Panel>}

    {attendance && <Panel title="Attendance history" action={<label className="inline-filter"><CalendarDays size={16}/>
      <select aria-label="Attendance period" value={days} onChange={event => {setDays(Number(event.target.value));setPage(0);}}>
        {ranges.map(range => <option key={range.days} value={range.days}>{range.label}</option>)}
      </select>
    </label>}>
      <dl className="profile-summary">
        <div><dt>Visits in period</dt><dd>{attendance.total}</dd></div>
        <div><dt>Days attended</dt><dd>{attendance.days_visited}</dd></div>
        <div><dt>Confirmed gym time</dt><dd>{minutes(attendance.confirmed_seconds)}</dd></div>
        <div><dt>Last visit</dt><dd>{attendance.last_visit ? formatDate(attendance.last_visit) : '—'}</dd></div>
      </dl>
      <AttendanceRows items={attendance.items} timezone={timezone} showMember={false}/>
      {attendance.total > pageSize && <div className="pager">
        <span>{page * pageSize + 1}–{Math.min((page + 1) * pageSize, attendance.total)} of {attendance.total} visits</span>
        <button className="button secondary small" disabled={!page || query.isPlaceholderData} onClick={() => setPage(page - 1)}>Newer</button>
        <button className="button secondary small" disabled={(page + 1) * pageSize >= attendance.total || query.isPlaceholderData} onClick={() => setPage(page + 1)}>Older</button>
      </div>}
    </Panel>}

    {!coach && <div className="profile-archive"><button className="button danger" disabled={action.waiting} onClick={async () => {
      if (!confirmArchive) {setConfirmArchive(true);return;}
      if (await action.run(() => api.delete('/members/' + encodeURIComponent(id)), 'Member archived')) window.location.hash = 'members';
    }}>{confirmArchive ? 'Confirm archive' : 'Archive member'}</button>
      {confirmArchive && <button className="button secondary" onClick={() => setConfirmArchive(false)}>Cancel</button>}
    </div>}
  </>;
}

function MembershipRecord({term,currency}: {term:Membership;currency?:string}) {
  return <div className="profile-record">
    <div><strong>{term.plan_name}</strong>
      <p>{dateText(term.starts_on,undefined,true)} – {dateText(term.ends_on,undefined,true)}</p>
      {(term.status === 'active' || term.status === 'frozen') && <p>{term.remaining_days ? term.remaining_days + ' days left' : 'Last day today'}</p>}</div>
    <div className="profile-record-end"><strong>{money(term.price_minor,currency)}</strong><small className="quiet">Plan fee</small><Status>{term.status}</Status></div>
  </div>;
}

function PaymentRecord({payment,timezone,disabled,receipt}: {
  payment:Payment;timezone?:string;disabled:boolean;receipt:()=>void;
}) {
  return <div className="profile-record">
    <div><strong>{payment.description}</strong><p>{dateText(payment.created_at,timezone,true)} · <span className="capitalize">{payment.method}</span></p>
      {payment.reference && <p>Reference {payment.reference}</p>}</div>
    <div className="profile-record-end"><strong>{money(payment.amount_minor,payment.currency)}</strong>
      <button className="button secondary small" disabled={disabled} onClick={receipt}><ArrowDownToLine size={15}/>Receipt</button>
    </div>
  </div>;
}
