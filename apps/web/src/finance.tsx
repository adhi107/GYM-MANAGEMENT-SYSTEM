import {useState} from 'react';
import {ArrowDownToLine, CircleDollarSign, CreditCard, Plus, Wallet} from 'lucide-react';
import type {Identity,Payment} from '@formline/shared-types';
import {Metric} from './dashboards';
import {api,download} from './state';
import {dateText,Empty,ErrorState,Loading,money,PageHeader,Panel,Table,useData} from './ui';
import {useAction} from './page-tools';
import type {Open} from './page-tools';

export function FinancePage({identity,open}: {identity:Identity;open:Open}) {
  const [start,setStart] = useState('');
  const [end,setEnd] = useState('');
  const [tab,setTab] = useState<'payments'|'expenses'>('payments');
  const memberProfiles = identity.features.includes('members') && identity.permissions.includes('members');
  const query = new URLSearchParams(start ? {starts_on:start} : {});
  if (end) query.set('ends_on',end);
  const summary = useData<{collected_minor:number;expenses_minor:number;cash_surplus_minor:number;payments:number}>('/finance/report?'+query);
  const payments = useData<Payment[]>(tab === 'payments' ? '/finance/payments' : null);
  const expenses = useData<{id:string;description:string;category:string;amount_minor:number;incurred_on:string}[]>(tab === 'expenses' ? '/finance/expenses' : null);
  const action = useAction();
  const currency = identity.tenant!.currency;
  const totals = summary.data;
  return <>
    <PageHeader title="Finances" caption="Track cash collections, expenses, and payment receipts." actions={<>
      <button className="button secondary" onClick={() => open('expense')}><Plus size={16}/>Record expense</button>
      <button className="button primary" onClick={() => open('payment')}><Plus size={17}/>Record payment</button></>}/>
    {action.feedback}{summary.error && <ErrorState error={summary.error}/>}
    <div className="date-filters"><label>From<input type="date" value={start} onChange={e => setStart(e.target.value)}/></label>
      <label>Through<input type="date" value={end} onChange={e => setEnd(e.target.value)}/></label></div>
    {summary.isLoading && <Loading/>}
    {totals && <div className="metric-grid">
      <Metric icon={CircleDollarSign} title="Cash collections" value={money(totals.collected_minor,currency)} foot={totals.payments+' payments'}/>
      <Metric icon={CreditCard} tone="sand" title="Expenses" value={money(totals.expenses_minor,currency)} foot="Recorded operating expenses"/>
      <Metric icon={Wallet} tone="blue" title="Cash surplus" value={money(totals.cash_surplus_minor,currency)} foot="Collections less recorded expenses"/>
    </div>}
    <Panel title="Transaction ledger" action={<div className="segments">{(['payments','expenses'] as const).map(value =>
      <button key={value} aria-pressed={tab === value} onClick={() => setTab(value)}>{value === 'payments' ? 'Payments' : 'Expenses'}</button>)}</div>}>
      {tab === 'payments' && <>{payments.error && <ErrorState error={payments.error}/>}
        {payments.isLoading && <Loading/>}
        {payments.data?.length ? <Table headers={['Member','Description','Amount','Method','Receipt']}>{payments.data.map(row =>
          <tr key={row.id}><td>{memberProfiles && row.member_id ? <a className="profile-link" href={'#members?member='+encodeURIComponent(row.member_id)}>
            <strong>{row.member_name}</strong></a> : <strong>{row.member_name}</strong>}</td><td>{row.description}</td><td>{money(row.amount_minor,row.currency)}</td>
            <td className="capitalize">{row.method}</td><td><button className="button secondary small" onClick={() =>
              action.run(async () => download(await api.blob('/finance/payments/'+row.id+'/invoice'),'receipt.pdf'),'')}><ArrowDownToLine size={15}/>PDF</button></td></tr>)}</Table> : payments.data && <Empty title="No payments recorded"/>}</>}
      {tab === 'expenses' && <>{expenses.error && <ErrorState error={expenses.error}/>}
        {expenses.isLoading && <Loading/>}
        {expenses.data?.length ? <Table headers={['Expense','Category','Date','Amount']}>{expenses.data.map(row =>
          <tr key={row.id}><td><strong>{row.description}</strong></td><td>{row.category}</td><td>{dateText(row.incurred_on)}</td><td>{money(row.amount_minor,currency)}</td></tr>)}</Table> : expenses.data && <Empty title="No expenses recorded"/>}</>}
    </Panel>
  </>;
}

