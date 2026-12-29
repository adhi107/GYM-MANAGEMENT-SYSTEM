import {useState} from 'react';
import {Building2, Plus, ShieldCheck, UsersRound} from 'lucide-react';
import type {Identity} from '@formline/shared-types';
import {api} from './state';
import {dateText,Empty,ErrorState,FormDialog,PageHeader,Panel,Status,Table,useData} from './ui';
import {options,useAction} from './page-tools';
import {AccountSetupForm,ResetMobileSignIn} from './account-setup';
import type {LoginSetupResult} from './account-setup';

type StaffAccount = {id:string;name:string;username:string;role:string;phone?:string|null;phone_setup_available:boolean};

export function SettingsPage({identity}: {identity:Identity}) {
  const [form,setForm] = useState('');
  const [staffSetup,setStaffSetup] = useState<StaffAccount>();
  const admin = identity.permissions.includes('manage_roles');
  const branches = useData<{id:string;name:string}[]>(identity.tenant ? '/branches' : null);
  const staff = useData<StaffAccount[]>(admin ? '/staff' : null);
  const sessions = useData<{id:string;created_at:string;expires_at:string;revoked:boolean}[]>('/auth/sessions');
  const roles = useData<{defaults:Record<string,string[]>;custom:{id:string;name:string}[]}>(admin ? '/roles' : null);
  const action = useAction();
  return <>
    <PageHeader title="Settings" caption="Manage your account and workspace." actions={<button className="button secondary" onClick={() => setForm('password')}><ShieldCheck size={16}/>Change password</button>}/>
    {action.feedback}
    <Panel title="Account profile"><div className="feature-row"><ShieldCheck size={21}/><div><strong>{identity.user.name}</strong>
      <p>{identity.user.username} · {identity.user.role.replaceAll('_',' ')}</p></div></div></Panel>
    <Panel title="Sign-in sessions">{sessions.error && <ErrorState error={sessions.error}/>}
      {sessions.data?.length ? <Table headers={['Signed in','Expires','Status','']}>{sessions.data.map(row =>
        <tr key={row.id}><td>{dateText(row.created_at)}</td><td>{dateText(row.expires_at)}</td><td><Status>{row.revoked ? 'Revoked' : 'Active'}</Status></td>
          <td>{!row.revoked && <button className="button secondary small" onClick={() => action.run(() => api.delete('/auth/sessions/'+row.id),'Session revoked')}>Revoke</button>}</td></tr>)}
      </Table> : sessions.data && <Empty title="No sign-in sessions"/>}</Panel>
    {identity.tenant && <Panel title="Branches" action={identity.permissions.includes('settings') && <button className="button secondary small" onClick={() => setForm('branch')}><Plus size={16}/>Add branch</button>}>
      {branches.error && <ErrorState error={branches.error}/>}
      {branches.data?.map(row => <div className="feature-row" key={row.id}><Building2 size={17}/><strong>{row.name}</strong></div>)}</Panel>}
    {admin && <Panel title="Staff accounts" action={<button className="button secondary small" onClick={() => setForm('staff')}><UsersRound size={16}/>Add staff</button>}>
      {staff.error && <ErrorState error={staff.error}/>}
      {staff.data?.length ? <Table headers={['Name','Username','Role','Sign-in']}>{staff.data.map(row => <tr key={row.id}><td><strong>{row.name}</strong></td>
        <td>{row.username}</td><td className="capitalize">{row.role.replaceAll('_',' ')}</td>
        <td>{row.phone_setup_available && <button className="button secondary small" onClick={() => setStaffSetup(row)}>Set up mobile sign-in</button>}</td>
      </tr>)}</Table> : staff.data && <Empty title="No staff accounts"/>}</Panel>}
    {form === 'password' && <FormDialog title="Change password" onClose={() => setForm('')} fields={[
      {name:'current',label:'Current password',type:'password',minLength:1},{name:'password',label:'New password',type:'password',minLength:6,hint:'Use at least 6 characters.'},
    ]} onSave={values => api.post('/auth/password',values)}/>}
    {form === 'branch' && <FormDialog title="Add branch" onClose={() => setForm('')} fields={[{name:'name',label:'Branch name'}]} onSave={values => api.post('/branches',values)}/>}
    {form === 'staff' && <AccountSetupForm title="Add staff account" onClose={() => setForm('')} fields={[
      {name:'name',label:'Full name'},{name:'phone',label:'Mobile number',type:'tel'},
      {name:'role',label:'Role',options:[...Object.keys(roles.data?.defaults ?? {}).filter(name => !['owner','customer','trial_member','family_member','corporate_member'].includes(name))
        .map(name => ({value:name,label:name.replaceAll('_',' ')})),...options(roles.data?.custom)]},
      {name:'branch_id',label:'Restricted branch',optional:true,options:options(branches.data)},
    ]} onSave={({branch_id,...values}) => api.post<LoginSetupResult>('/staff',{...values,branch_ids:branch_id ? [branch_id] : []})}/>}
    {staffSetup && <ResetMobileSignIn endpoint={'/staff/'+encodeURIComponent(staffSetup.id)+'/phone-setup'}
      phone={staffSetup.phone} close={() => setStaffSetup(undefined)}/>}
  </>;
}

