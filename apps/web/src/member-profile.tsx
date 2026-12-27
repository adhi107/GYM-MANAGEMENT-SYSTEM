import {useEffect, useState} from 'react';
import {Archive, ArrowDownToLine, ArrowLeft, CalendarDays, Dumbbell, Plus, ShieldCheck, UserMinus, Utensils} from 'lucide-react';
import type {Identity, MemberProfile as MemberDetails, Membership, Payment} from '@formline/shared-types';
import {AttendanceRows} from './dashboards';
import type {Open} from './page-tools';
import {daysBefore, localDate, route, useAction} from './page-tools';
import {api, download} from './state';
import {Avatar, dateText, Dialog, Empty, ErrorState, Loading, minutes, money, Panel, Status, TextLink, useData} from './ui';
import {PaginatedList, Pagination} from './pagination';

const ranges = [{days:7,label:'7 days'}, {days:30,label:'30 days'}, {days:90,label:'90 days'}, {days:0,label:'All time'}];

export function MemberProfile({id, identity, open}: {id:string;identity:Identity;open:Open}) {
  const [days, setDays] = useState(30);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(10);
  const [lifecycle, setLifecycle] = useState<'archive'|'deactivate'|'reactivate'|'restore'>();
  const profilePath = '/profile/members/' + encodeURIComponent(id) + '?days=' + days + '&offset=' + page * pageSize + '&limit=' + pageSize;
  const query = useData<MemberDetails>(profilePath,undefined,true);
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
  const archived = member.status === 'archived';
  const enabled = ['active','trial'].includes(member.status);
  const accessAction = archived ? 'restore' : enabled ? 'deactivate' : 'reactivate';
  const lifecycleText = {
    archive:['Archive member','Remove this member from the active directory and disable sign-in. Their history stays available in Archived members.','Member archived'],
    deactivate:['Deactivate member','Disable member sign-in and check-in. Membership dates, payments, and training history are preserved.','Member deactivated'],
    reactivate:['Reactivate member','Allow the member to sign in again. Gym check-in still requires a valid membership.','Member reactivated'],
    restore:['Restore member','Return this member to the directory with their previous status and history.','Member restored'],
  };
  async function updateAccess() {
    if (!lifecycle) return;
    const path = '/members/' + encodeURIComponent(id);
    if (await action.run(() => {
      if (lifecycle === 'archive') return api.delete(path);
      if (lifecycle === 'restore') return api.post(path+'/restore');
      return api.patch(path,{status:lifecycle === 'deactivate' ? 'inactive' : 'active'});
    },lifecycleText[lifecycle][2])) setLifecycle(undefined);
  }
  const memberships = can('memberships') ? query.data.memberships : undefined;
  const attendance = can('attendance') ? query.data.attendance : undefined;
  const fees = can('finance') ? query.data.fees : undefined;
  const current = memberships?.find(term => term.status === 'active' || term.status === 'frozen');
  const next = memberships?.filter(term => term.status === 'scheduled').at(-1);
  const highlighted = current ?? next;
  const paymentHistory = fees?.payments ?? [];
  const pastMemberships = memberships?.filter(term => term.id !== current?.id && term.id !== next?.id) ?? [];
  const formatDate = (date:string) => dateText(date, timezone, true);

  return <>
    {back}
    <section className="panel profile-identity" aria-labelledby="profile-name">
      <div className="profile-identity-top">
        <div className="person profile-person"><Avatar name={member.name} size={55}/>
          <div><h1 id="profile-name">{member.name}</h1><Status>{member.status}</Status></div>
        </div>
        <div className="page-actions">
          {!coach && !archived && <button className="button secondary" onClick={() => open('edit-member:' + id)}>Edit profile</button>}
          {enabled && identity.permissions.includes('manage_roles') && <button className="button secondary"
            onClick={() => open('phone-setup:' + id)}>Set up mobile sign-in</button>}
          {!coach && <button className="button secondary" onClick={() => setLifecycle(accessAction)}>
            {accessAction === 'deactivate' ? <UserMinus size={16}/> : <ShieldCheck size={16}/>}
            {lifecycleText[accessAction][0]}</button>}
          {!coach && !archived && <button className="button danger" onClick={() => setLifecycle('archive')}><Archive size={16}/>Archive member</button>}
          {!archived && can('progress') && member.progress_consent && <a className="button secondary" href={'#progress?member=' + encodeURIComponent(id)}>Progress</a>}
          {!archived && can('workouts') && <a className="button secondary" href={'#'+route('workouts',{member:id})}><Dumbbell size={16}/>Training</a>}
          {!archived && can('nutrition') && <a className="button secondary" href={'#'+route('nutrition',{member:id,tab:'schedule'})}><Utensils size={16}/>Meal plan</a>}
        </div>
      </div>
      <dl className="profile-facts">
        <div><dt>Phone</dt><dd>{member.phone ? <a href={'tel:' + member.phone}>{member.phone}</a> : '—'}</dd></div>
        <div><dt>Email</dt><dd>{member.email ? <a href={'mailto:' + member.email}>{member.email}</a> : '—'}</dd></div>
        <div><dt>Joined</dt><dd>{formatDate(member.joined_on)}</dd></div>
        <div><dt>Branch</dt><dd>{branch_name ?? member.branch_id}</dd></div>
        <div><dt>Trainer</dt><dd>{trainer_name ?? 'Unassigned'} {!coach && !archived &&
          <button className="text-link trainer-change" onClick={() => open('change-trainer:'+id)}>Change</button>}</dd></div>
        <div><dt>Member ID</dt><dd>{member.id}</dd></div>
        {member.baseline_kg != null && <div><dt>Joining weight</dt><dd>{member.baseline_kg} kg</dd></div>}
        {member.goal && <div className="profile-goal"><dt>Fitness goal</dt><dd>{member.goal}</dd></div>}
      </dl>
    </section>

    {!lifecycle && action.feedback}
    {query.error && <ErrorState error={query.error} retry={() => query.refetch()}/>}
    {memberships && <Panel title="Membership" action={!coach && !archived && <button className="button secondary" onClick={() =>
      open('membership:' + id)}><Plus size={16}/>Assign membership</button>}>
      {highlighted ? <MembershipRecord term={highlighted} currency={currency}/>
        : <Empty title="No active or scheduled membership"/>}
      {(next && current) && <MembershipRecord term={next} currency={currency}/>}
      {pastMemberships.length > 0 && <details className="profile-membership-history">
        <summary>Membership history</summary>
        <PaginatedList items={pastMemberships} label="Membership history">{items => items.map(term => <MembershipRecord
          key={term.id} term={term} currency={currency}/>)}</PaginatedList>
      </details>}
    </Panel>}

    {fees && <Panel title="Fees and payments" action={!archived && <button className="button secondary" onClick={() =>
      open('payment:' + id)}><Plus size={16}/>Record payment</button>}>
      {!!fees.payments.length && <dl className="profile-summary">
        <div><dt>Total paid</dt><dd>{Object.entries(fees.totals).map(([code, amount]) => money(amount, code)).join(' · ')}</dd></div>
        <div><dt>Last payment</dt><dd>{formatDate(fees.payments[0].created_at)}</dd></div>
        <div><dt>Recorded payments</dt><dd>{archived ? fees.payments.length :
          <TextLink to={route('finance',{member:id})}>{fees.payments.length} payments</TextLink>}</dd></div>
      </dl>}
      {paymentHistory.length ? <PaginatedList items={paymentHistory} label="Payment history" changeSize>{items => items.map(payment =>
        <PaymentRecord key={payment.id} payment={payment} timezone={timezone}
        disabled={action.waiting} receipt={() => void action.run(async () => {
          download(await api.blob('/finance/payments/' + encodeURIComponent(payment.id) + '/invoice'), 'receipt.pdf');
        }, '')}/>)}</PaginatedList> : <Empty title="No payments recorded"/>}
    </Panel>}

    {attendance && <Panel title="Attendance history" action={<label className="inline-filter"><CalendarDays size={16}/>
      <select aria-label="Attendance period" value={days} onChange={event => {setDays(Number(event.target.value));setPage(0);}}>
        {ranges.map(range => <option key={range.days} value={range.days}>{range.label}</option>)}
      </select>
    </label>}>
      <dl className="profile-summary">
        <div><dt>Visits in period</dt><dd>{archived ? attendance.total : <TextLink to={route('attendance',{
          member:id,starts_on:days ? daysBefore(localDate(timezone),days-1) : undefined,
        })}>{attendance.total} visits</TextLink>}</dd></div>
        <div><dt>Days attended</dt><dd>{attendance.days_visited}</dd></div>
        <div><dt>Confirmed gym time</dt><dd>{minutes(attendance.confirmed_seconds)}</dd></div>
        <div><dt>Last visit</dt><dd>{attendance.last_visit ? formatDate(attendance.last_visit) : '—'}</dd></div>
      </dl>
      <AttendanceRows items={attendance.items} timezone={timezone} showMember={false}/>
      <Pagination label="Member attendance" page={page} size={pageSize} total={attendance.total} busy={query.isPlaceholderData}
        onPage={setPage} onSize={value => {setPageSize(value);setPage(0);}}/>
    </Panel>}

    {lifecycle && <Dialog title={lifecycleText[lifecycle][0]} onClose={() => {if (!action.waiting) setLifecycle(undefined);}}>
      <div className="dialog-form"><p>{lifecycleText[lifecycle][1]}</p>{action.feedback}
        <div className="dialog-actions">
          <button className="button secondary" disabled={action.waiting} onClick={() => setLifecycle(undefined)}>Cancel</button>
          <button className={'button '+(['archive','deactivate'].includes(lifecycle) ? 'danger' : 'primary')}
            disabled={action.waiting} onClick={updateAccess}>{lifecycleText[lifecycle][0]}</button>
        </div>
      </div>
    </Dialog>}
  </>;
}

function MembershipRecord({term,currency}: {term:Membership;currency?:string}) {
  return <div className="profile-record">
    <div><strong>{term.plan_name}</strong>
      <p>{dateText(term.starts_on,undefined,true)} – {dateText(term.ends_on,undefined,true)}</p>
      {(term.status === 'active' || term.status === 'frozen') && <p>{term.remaining_days ? term.remaining_days + ' days left' : 'Last day today'}</p>}</div>
    <div className="profile-record-end"><strong>{money(term.price_minor,currency)}</strong><small className="quiet">Plan fee</small>
      {!!term.joining_fee_minor && <small className="quiet">+ {money(term.joining_fee_minor,currency)} joining fee</small>}
      <Status>{term.status}</Status></div>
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
