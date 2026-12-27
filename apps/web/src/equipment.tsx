import {useState} from 'react';
import type {AssignedEquipment,CatalogueEquipment,EquipmentGuide} from '@formline/shared-types/equipment';
import {api} from './state';
import {Dialog,Empty,ErrorState,FormDialog,Loading,PageHeader,Panel,Status,useData} from './ui';
import {MemberSelector,options,useAction} from './page-tools';
import type {Branch} from './page-tools';

function Guide({guide}: {guide:EquipmentGuide}) {
  return <div className="detail-stack">
    <p>{guide.uses}</p>
    <dl>
      <dt><strong>Set up</strong></dt><dd>{guide.setup}</dd>
      <dt><strong>How to use it</strong></dt><dd>{guide.technique}</dd>
      <dt><strong>What to watch for</strong></dt><dd>{guide.avoid}</dd>
    </dl>
    {guide.source && <a className="text-link" href={guide.source} target="_blank" rel="noreferrer">Technique reference</a>}
  </div>;
}

export function EquipmentCatalogue({branch,close}: {branch:string;close:()=>void}) {
  const catalogue = useData<CatalogueEquipment[]>('/equipment/catalogue');
  const branches = useData<Branch[]>('/branches');
  const [query,setQuery] = useState('');
  const [selected,setSelected] = useState<CatalogueEquipment>();
  const [checked,setChecked] = useState<string[]>([]);
  const [targetBranch,setTargetBranch] = useState(branch);
  const action = useAction();
  const branchId = targetBranch || branches.data?.[0]?.id || '';
  if (selected && branches.data) return <FormDialog title={'Register '+selected.name} submit="Add to gym"
    onClose={() => setSelected(undefined)} fields={[
      {name:'asset_code',label:'Asset code',hint:'Use the gym’s unique code for this piece of equipment.'},
      {name:'branch_id',label:'Branch',options:options(branches.data),initial:branchId},
    ]} preview={() => <Guide guide={selected}/>}
    onSave={values => api.post('/equipment/from-catalogue',{...values,catalogue_id:selected.id})}
    onSaved={close}/>;
  const items = catalogue.data?.filter(guide => (guide.name+' '+guide.category).toLowerCase().includes(query.trim().toLowerCase()));
  return <Dialog title="Equipment catalogue" onClose={close}><div className="dialog-form">
    <div className="filter-bar">
      <label>Search equipment<input value={query} onChange={event => setQuery(event.target.value)} placeholder="Name or category"/></label>
      <label>Branch<select value={branchId} onChange={event => setTargetBranch(event.target.value)}>
        {branches.data?.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>
    </div>
    {action.feedback}
    <div className="row-actions"><button type="button" className="button primary" disabled={!checked.length || !branchId || action.waiting}
      onClick={async () => {
        if (await action.run(() => api.post('/equipment/catalogue/register',{catalogue_ids:checked,branch_id:branchId}),'Equipment registered')) close();
      }}>Add selected equipment ({checked.length})</button></div>
    {(catalogue.isLoading || branches.isLoading) && <Loading/>}
    {(catalogue.error || branches.error) && <ErrorState error={catalogue.error || branches.error}/>}
    {items?.map(guide => <div key={guide.id} className="tile">
      <label className="checkbox"><input type="checkbox" checked={checked.includes(guide.id)} onChange={event => {
        const chosen = event.target.checked;
        setChecked(ids => chosen ? [...ids,guide.id] : ids.filter(id => id !== guide.id));
      }}/>{guide.name}</label>
      <details>
        <summary>{guide.category} · How to use</summary>
        <Guide guide={guide}/>
        <button type="button" className="button secondary small" disabled={!branches.data?.length}
          onClick={() => setSelected(guide)}>Register with a custom asset code</button>
      </details>
    </div>)}
    {items?.length === 0 && <Empty title="No matching equipment"/>}
  </div></Dialog>;
}

export function EquipmentAssignments({asset,close}: {asset:{id:string;name:string;status:string};close:()=>void}) {
  const endpoint = '/equipment/'+encodeURIComponent(asset.id)+'/assignments';
  const assignments = useData<{member_id:string;member_name:string}[]>(endpoint);
  const action = useAction();
  const [member,setMember] = useState('');
  return <Dialog title={asset.name+' assignments'} onClose={close}><div className="dialog-form">
    {action.feedback}
    {assignments.isLoading && <Loading/>}{assignments.error && <ErrorState error={assignments.error}/>}
    {asset.status === 'operational' && <div className="row-actions">
      <MemberSelector member={member} onChange={setMember}/>
      <button className="button primary" disabled={!member || action.waiting} onClick={async () => {
        if (await action.run(() => api.put(endpoint+'/'+encodeURIComponent(member),{}),'Equipment assigned')) setMember('');
      }}>Assign equipment</button>
    </div>}
    {assignments.data?.map(row => <div className="feature-row" key={row.member_id}>
      <strong>{row.member_name}</strong>
      <button className="button secondary small" disabled={action.waiting}
        onClick={() => action.run(() => api.delete(endpoint+'/'+encodeURIComponent(row.member_id)),'Assignment removed')}>Remove</button>
    </div>)}
    {assignments.data?.length === 0 && <Empty title="No equipment assignments"/>}
  </div></Dialog>;
}

export function MyEquipment() {
  const equipment = useData<AssignedEquipment[]>('/equipment/assigned');
  return <>
    <PageHeader title="My equipment" caption="See the equipment your gym assigned and how to use it."/>
    {equipment.isLoading && <Loading/>}{equipment.error && <ErrorState error={equipment.error}/>}
    {equipment.data?.length === 0 && <Empty title="Your gym hasn’t assigned equipment yet"/>}
    {equipment.data?.map(asset => <Panel key={asset.id} title={asset.name} caption={asset.asset_code}
      action={<Status>{asset.status === 'operational' ? 'Available' : asset.status === 'service' ? 'Out for service' : 'Retired'}</Status>}>
      {asset.guide && <Guide guide={asset.guide}/>}
      {asset.instructions && <><h3>Gym instructions</h3><p style={{whiteSpace:'pre-wrap'}}>{asset.instructions}</p></>}
      <p>Follow the instructions on your gym’s specific model. Ask gym staff to show you the setup if you’re new to it.</p>
    </Panel>)}
  </>;
}
