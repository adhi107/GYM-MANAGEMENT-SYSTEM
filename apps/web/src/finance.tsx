import {useEffect,useState} from 'react';
import {ArrowDownToLine, CircleDollarSign, CreditCard, Plus, Wallet} from 'lucide-react';
import {Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis} from 'recharts';
import type {Identity, Payment} from '@formline/shared-types';
import {expenseCategories} from '@formline/shared-types/form-options';
import {Metric} from './dashboards';
import {api,download} from './state';
import {dateText,Dialog,DownloadButton,Empty,ErrorState,FormDialog,Loading,money,PageHeader,Panel,Table,useData} from './ui';
import type {Field} from './ui';
import {BranchFilter,changeFilters,choices,daysBefore,localDate,options,route,useAction} from './page-tools';
import type {Branch,List,Open,PageParams} from './page-tools';
import {Pagination} from './pagination';

type Expense = {
  id:string; description:string; category:string; amount_minor:number; incurred_on:string; branch_id:string; version:number;
  vendor?:string; reference?:string; notes?:string; corrections?:{reason:string;changed_at:string}[];
};
type Summary = {
  collected_minor:number; expenses_minor:number; cash_surplus_minor:number; payments:number; expense_count?:number;
  by_method:Record<string,number>; by_category?:{category:string;amount_minor:number}[];
  trend?:{period:string;collected_minor:number;expenses_minor:number}[];
};

export function FinancePage({identity,params,open}: {identity:Identity;params:PageParams;open:Open}) {
  const [search,setSearch] = useState('');
  const [page,setPage] = useState(0);
  const [size,setSize] = useState(10);
  const [form,setForm] = useState<{kind:'new'|'repeat'|'correct';row?:Expense;key:string}>();
  const [expense,setExpense] = useState<Expense>();
  const member = params.get('member');
  const tab = member ? 'payments' : params.get('tab') || 'payments';
  const today = localDate(identity.tenant?.timezone);
  const start = params.get('starts_on') ?? (member ? '' : today.slice(0,7)+'-01');
  const end = params.get('ends_on') ?? (member ? '' : today);
  const branch = params.get('branch') || '';
  const category = params.get('category') || '';
  const method = params.get('method') || '';
  const invalid = !!(start && end && start > end);
  const memberProfiles = identity.features.includes('members') && identity.permissions.includes('members');
  const canExport = identity.features.includes('exports') && identity.permissions.includes('exports');
  const dates = {starts_on:start,ends_on:end,branch};
  const summary = useData<Summary>(invalid || member ? null : route('/finance/report',dates));
  const normalized = search.trim().slice(0,100);
  const offset = page*size;
  const payments = useData<List<Payment>>(tab === 'payments' && !invalid ?
    route('/finance/payments/page',{...dates,member_id:member,method,q:normalized,offset,limit:size}) : null,undefined,true);
  const expenses = useData<List<Expense>>(tab === 'expenses' && !invalid ?
    route('/finance/expenses/page',{...dates,category,q:normalized,offset,limit:size}) : null,undefined,true);
  const ledger = tab === 'payments' ? payments : expenses;
  const total = ledger.isPlaceholderData ? undefined : ledger.data?.total;
  useEffect(() => {setPage(0);},[start,end,branch,method,normalized,category,tab,member]);
  useEffect(() => {
    if (total != null && page*size >= total && page > 0) setPage(Math.max(0,Math.ceil(total/size)-1));
  },[page,size,total]);
  const branches = useData<Branch[]>(form ? '/branches' : null);
  const action = useAction();
  const currency = identity.tenant!.currency;
  const totals = summary.data;
  const categories = totals?.by_category ?? [];
  const link = (values:Record<string,string | null> = {}) => route('finance',{...dates,member,...values});
  const change = (values:Record<string,string|null>) => changeFilters('finance',params,values);
  function openPeriod(period:string, view:string) {
    if (period.length < 7) return;
    const first = period.length === 7 ? period+'-01' : period;
    const next = new Date(first+'T00:00:00Z');
    next.setUTCMonth(next.getUTCMonth()+1,0);
    const last = period.length === 7 ? next.toISOString().slice(0,10) : period;
    window.location.hash = link({tab:view,starts_on:start && start > first ? start : first,ends_on:end && end < last ? end : last});
  }
  const shownPayments = payments.data?.items;
  const shownExpenses = expenses.data?.items;
  const pager = ledger.data && <Pagination label={tab === 'payments' ? 'Payments' : 'Expenses'} total={ledger.data.total} page={page}
    size={size} busy={ledger.isPlaceholderData} onPage={setPage} onSize={value => {setSize(value);setPage(0);}}/>;
  function startExpense(kind:'new'|'repeat'|'correct', row?:Expense) {
    setExpense(undefined);
    setForm({kind,row,key:crypto.randomUUID()});
  }
  const row = form?.row;
  const correction = form?.kind === 'correct';
  const fields:Field[] = [
    {name:'description',label:'Description',initial:row?.description},
    {name:'category',label:'Category',initial:row?.category,suggestions:[...new Set([...expenseCategories,...(summary.data?.by_category ?? []).map(row => row.category)])]},
    {name:'amount',label:'Amount ('+currency+')',type:'number',min:.01,step:'.01',initial:row ? row.amount_minor/100 : undefined},
    {name:'incurred_on',label:'Expense date',type:'date',initial:correction ? row?.incurred_on : today},
    ...(!correction ? [{name:'branch_id',label:'Branch',initial:row?.branch_id || branch || branches.data?.[0]?.id,options:options(branches.data)}] : []),
    {name:'vendor',label:'Vendor',optional:true,initial:row?.vendor},
    {name:'reference',label:'Invoice or receipt number',optional:true,initial:form?.kind === 'repeat' ? '' : row?.reference},
    {name:'notes',label:'Notes',optional:true,type:'textarea',initial:row?.notes},
    ...(correction ? [{name:'reason',label:'Reason for the correction',type:'textarea'}] : []),
  ];
  return <>
    <PageHeader title="Finances" caption="Review cash flow, payment receipts, and spending by branch and category." actions={<>
      <button className="button secondary" onClick={() => startExpense('new')}><Plus size={16}/>Record expense</button>
      <button className="button primary" onClick={() => open('payment'+(member ? ':'+member : ''))}><Plus size={17}/>Record payment</button></>}/>
    {action.feedback}{summary.error && <ErrorState error={summary.error} retry={() => summary.refetch()}/>}
    <div className="filter-bar filter-surface">
      <BranchFilter value={branch} onChange={value => change({branch:value})}/>
      <label>From<input type="date" value={start} onChange={e => change({starts_on:e.target.value})}/></label>
      <label>Through<input type="date" value={end} onChange={e => change({ends_on:e.target.value})}/></label>
      <button className="button secondary" onClick={() => change({starts_on:today.slice(0,7)+'-01',ends_on:today})}>This month</button>
      <button className="button secondary" onClick={() => change({starts_on:daysBefore(today,29),ends_on:today})}>Last 30 days</button>
      {member && <a className="text-link" href="#finance">Clear member filter</a>}
    </div>
    {invalid && <ErrorState error={new Error('Choose an end date on or after the start date.')}/>}
    {summary.isLoading && <Loading/>}
    {totals && <div className="metric-grid finance-metrics">
      <Metric icon={CircleDollarSign} title="Cash collections" value={money(totals.collected_minor,currency)} foot={totals.payments+' payments'} to={link({tab:'payments'})}/>
      <Metric icon={CreditCard} tone="sand" title="Expenses" value={money(totals.expenses_minor,currency)}
        foot={totals.expense_count === undefined ? 'Recorded operating expenses' : totals.expense_count+' expenses'} to={link({tab:'expenses'})}/>
      <Metric icon={Wallet} tone="blue" title="Cash surplus" value={money(totals.cash_surplus_minor,currency)} foot="Collections less recorded expenses" to={link({tab:'summary'})}/>
    </div>}
    <nav className="module-nav" aria-label="Finance views">{(member ? ['payments'] : ['payments','expenses','summary']).map(value =>
      <a className="button secondary" key={value} aria-current={tab === value ? 'page' : undefined}
        href={'#'+link({tab:value})} onClick={() => setSearch('')}>{value === 'summary' ? 'Cash flow analysis' : value === 'expenses' ? 'Expenses' : 'Payments'}</a>)}</nav>
    {tab === 'summary' && totals && <>
      <Panel title="Cash flow over time" caption="Collections and expenses in the selected period">
        {totals.trend?.length ? <div className="chart-box finance-chart chart-interactive">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <BarChart data={totals.trend} margin={{top:10,right:15,bottom:8,left:10}}>
              <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="4 4"/>
              <XAxis dataKey="period" minTickGap={25} tickFormatter={value => value.length === 7 ?
                new Intl.DateTimeFormat('en-GB',{month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(value+'-01')) : dateText(value)}
                tick={{fill:'var(--muted)',fontSize:11}}/>
              <YAxis width={70} tick={{fill:'var(--muted)',fontSize:11}} tickFormatter={value => money(value,currency)}/>
              <Tooltip formatter={value => money(Number(value),currency)} labelFormatter={value => String(value)}
                cursor={{fill:'var(--raised)',opacity:.7}} labelStyle={{color:'var(--text)'}}
                contentStyle={{background:'var(--raised)',border:'1px solid var(--border)',borderRadius:10}}/>
              <Legend/><Bar dataKey="collected_minor" fill="var(--chart-income)" name="Collections" radius={[4,4,0,0]} isAnimationActive={false}
                onClick={point => openPeriod(String(point.payload?.period ?? ''),'payments')}/>
              <Bar dataKey="expenses_minor" fill="var(--chart-expense)" name="Expenses" radius={[4,4,0,0]} isAnimationActive={false}
                onClick={point => openPeriod(String(point.payload?.period ?? ''),'expenses')}/>
            </BarChart>
          </ResponsiveContainer>
        </div> : <Empty title="No cash flow data in this period"/>}
      </Panel>
      <div className="dashboard-grid">
        <Panel title="Spending by category">
          {categories.length ? <div className="insight-list">{categories.map(item => <a key={item.category}
            href={'#'+link({tab:'expenses',category:item.category})}>
            <span>{item.category}</span><strong>{money(item.amount_minor,currency)}</strong>
            <progress value={item.amount_minor} max={totals.expenses_minor || 1} aria-label={item.category+' share of expenses'}/>
          </a>)}</div> : <Empty title="No expenses in this period"/>}
        </Panel>
        <Panel title="Collections by payment method">
          {Object.keys(totals.by_method).length ? <div className="insight-list">{Object.entries(totals.by_method).map(([value,amount]) =>
            <a key={value} href={'#'+link({tab:'payments',method:value})}><span className="capitalize">{value}</span><strong>{money(amount,currency)}</strong>
              <progress value={amount} max={totals.collected_minor || 1} aria-label={value+' share of collections'}/></a>)}</div> :
            <Empty title="No payments in this period"/>}
        </Panel>
      </div>
    </>}
    {tab === 'payments' && <Panel title="Payment ledger" caption={payments.data ? payments.data.total+' payments' : undefined}
      action={canExport && !!payments.data?.total && <DownloadButton onClick={() => action.run(async () => {
        download(await api.blob(route('/finance/payments/export',{...dates,member_id:member,method,q:search})),'payments.csv');
      },'')}>Export payments</DownloadButton>}>
      <div className="filter-bar">
        <label>Search payments<input placeholder="Member, description, or reference" maxLength={100} value={search} onChange={event => setSearch(event.target.value)}/></label>
        <label>Payment method<select value={method} onChange={event => change({method:event.target.value})}><option value="">All methods</option>
          {choices(['cash','upi','card','transfer','online']).map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
      </div>
      {payments.error && <ErrorState error={payments.error} retry={() => payments.refetch()}/>}
      {payments.isLoading && <Loading/>}
      {shownPayments?.length ? <Table paginate={false} headers={['Member','Description','Date','Amount','Method','Receipt']}>{shownPayments.map(item =>
        <tr key={item.id}><td>{memberProfiles && item.member_id ? <a className="profile-link" href={'#'+route('members',{member:item.member_id})}>
          <strong>{item.member_name}</strong></a> : <strong>{item.member_name}</strong>}</td><td>{item.description}</td>
          <td>{dateText(item.created_at,identity.tenant?.timezone,true)}</td><td>{money(item.amount_minor,item.currency)}</td>
          <td className="capitalize">{item.method}</td><td><button className="button secondary small" onClick={() =>
            action.run(async () => download(await api.blob('/finance/payments/'+item.id+'/invoice'),'receipt.pdf'),'')}><ArrowDownToLine size={15}/>PDF</button></td></tr>)}</Table> :
        payments.data && <Empty title="No matching payments"/>}
      {pager}
    </Panel>}
    {tab === 'expenses' && <Panel title="Expense ledger" caption={expenses.data ? expenses.data.total+' expenses' : undefined}
      action={canExport && <DownloadButton onClick={() => !invalid && action.run(async () => {
        download(await api.blob(route('/finance/expenses/export',{...dates,category,q:search})),'expenses.csv');
      },'')}>Export CSV</DownloadButton>}>
      <div className="filter-bar">
        <label>Search expenses<input placeholder="Description, vendor, or reference" value={search} maxLength={100} onChange={event => setSearch(event.target.value)}/></label>
        <label>Category<select value={category} onChange={event => change({category:event.target.value})}>
          <option value="">All categories</option>{[...new Set([category,...categories.map(item => item.category)])].filter(Boolean)
            .sort().map(value => <option key={value}>{value}</option>)}</select></label>
      </div>
      {expenses.error && <ErrorState error={expenses.error} retry={() => expenses.refetch()}/>}
      {expenses.isLoading && <Loading/>}
      {shownExpenses?.length ? <Table paginate={false} headers={['Expense','Category','Vendor','Date','Amount','Actions']}>{shownExpenses.map(item =>
        <tr key={item.id}><td><button className="text-link" onClick={() => setExpense(item)}>{item.description}</button></td>
          <td>{item.category}</td><td>{item.vendor || '—'}</td><td>{dateText(item.incurred_on,undefined,true)}</td><td>{money(item.amount_minor,currency)}</td>
          <td><button className="button secondary small" onClick={() => startExpense('repeat',item)}>Repeat expense</button></td></tr>)}</Table> :
        expenses.data && <Empty title="No matching expenses"/>}
      {pager}
    </Panel>}
    {expense && <Dialog title={expense.description} onClose={() => setExpense(undefined)}>
      <div className="dialog-form"><strong>{money(expense.amount_minor,currency)} · {expense.category}</strong>
        <p>{dateText(expense.incurred_on,undefined,true)}{expense.vendor && ' · '+expense.vendor}</p>
        {expense.reference && <p>Reference {expense.reference}</p>}{expense.notes && <p>{expense.notes}</p>}
        {!!expense.corrections?.length && <details><summary>Correction history</summary><ul>
          {expense.corrections.map((entry,index) => <li key={index}>{dateText(entry.changed_at,identity.tenant?.timezone,true)} · {entry.reason}</li>)}</ul></details>}
        <div className="dialog-actions">
          <button className="button secondary" onClick={() => startExpense('repeat',expense)}>Repeat expense</button>
          <button className="button primary" onClick={() => startExpense('correct',expense)}>Correct expense</button>
        </div>
      </div>
    </Dialog>}
    {form && (branches.isLoading ? <Dialog title="Loading expense form" onClose={() => setForm(undefined)}><Loading/></Dialog> :
      branches.error ? <Dialog title="Unable to load branches" onClose={() => setForm(undefined)}><ErrorState error={branches.error}/></Dialog> :
      <FormDialog key={form.key} title={correction ? 'Correct expense' : form.kind === 'repeat' ? 'Repeat expense' : 'Record expense'}
        fields={fields} submit={correction ? 'Save correction' : 'Record expense'} onClose={() => setForm(undefined)}
        onSave={({amount,...values}) => correction ?
          api.patch('/finance/expenses/'+row!.id,{...values,amount_minor:Math.round(amount*100),version:row!.version}) :
          api.post('/finance/expenses',{...values,amount_minor:Math.round(amount*100),idempotency_key:form.key})}/>)}
  </>;
}
