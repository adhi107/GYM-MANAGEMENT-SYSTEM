import {useState} from 'react';
import {Activity,ArrowLeft,ArrowUpRight,Check,Dumbbell,Move,Weight} from 'lucide-react';
import type {AssignedEquipment,CatalogueEquipment,EquipmentGuide} from '@formline/shared-types/equipment';
import {api} from './state';
import {Dialog,Empty,ErrorState,FormDialog,Loading,PageHeader,Panel,Status,useData} from './ui';
import {MemberSelector,options,useAction} from './page-tools';
import type {Branch} from './page-tools';

const categoryIcons = {Cardio:Activity,'Strength machines':Dumbbell,'Free weights':Weight,'Functional equipment':Move};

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
  const [guide,setGuide] = useState<CatalogueEquipment>();
  const [checked,setChecked] = useState<string[]>([]);
  const [targetBranch,setTargetBranch] = useState(branch);
  const action = useAction();
  const branchId = branches.data?.find(row => row.id === targetBranch)?.id ?? branches.data?.[0]?.id ?? '';
  if (selected && branches.data) return <FormDialog title={'Register '+selected.name} submit="Add to gym"
    onClose={() => setSelected(undefined)} fields={[
      {name:'asset_code',label:'Asset code',hint:'Use the gym’s unique code for this piece of equipment.'},
      {name:'branch_id',label:'Branch',options:options(branches.data),initial:branchId},
    ]} preview={() => <Guide guide={selected}/>}
    onSave={values => api.post('/equipment/from-catalogue',{...values,catalogue_id:selected.id})}
    onSaved={close}/>;
  if (guide) return <Dialog title={guide.name} onClose={() => setGuide(undefined)}><div className="dialog-form">
    <button type="button" className="button secondary small equipment-back" autoFocus onClick={() => setGuide(undefined)}>
      <ArrowLeft size={15}/>Back to equipment
    </button>
    <Guide guide={guide}/>
    <div className="dialog-actions"><button type="button" className="button secondary" disabled={!branchId}
      onClick={() => setSelected(guide)}>Register with a custom asset code</button></div>
  </div></Dialog>;
  const items = catalogue.data?.filter(guide => (guide.name+' '+guide.category).toLowerCase().includes(query.trim().toLowerCase()));
  return <Dialog title="Equipment catalogue" className="equipment-catalogue-dialog" onClose={close}><div className="dialog-form equipment-catalogue-body">
    <div className="equipment-catalogue-filters">
      <label>Search equipment<input value={query} onChange={event => setQuery(event.target.value)} placeholder="Name or category"/></label>
      <label>Branch<select value={branchId} onChange={event => setTargetBranch(event.target.value)}>
        {branches.data?.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>
    </div>
    {(catalogue.isLoading || branches.isLoading) && <Loading/>}
    {(catalogue.error || branches.error) && <ErrorState error={catalogue.error || branches.error}
      retry={() => Promise.all([catalogue.refetch(),branches.refetch()])}/>}
    {!!items?.length && <div className="equipment-catalogue-grid" role="group" aria-label="Equipment choices">
      {items.map(item => {
        const isChecked = checked.includes(item.id);
        const Icon = categoryIcons[item.category as keyof typeof categoryIcons] ?? Dumbbell;
        return <article className="equipment-option" data-selected={isChecked} key={item.id}>
          <label className="equipment-option-choice">
            <input type="checkbox" aria-label={item.name} checked={isChecked} disabled={action.waiting} onChange={event => {
              const chosen = event.target.checked;
              setChecked(ids => chosen ? [...ids,item.id] : ids.filter(id => id !== item.id));
            }}/>
            <span className="equipment-option-top" aria-hidden="true"><span className="equipment-option-icon"><Icon size={24}/></span>
              <span className="equipment-option-check">{isChecked && <Check size={15} strokeWidth={2.6}/>}</span></span>
            <span className="equipment-option-category">{item.category}</span>
            <strong>{item.name}</strong>
            <span className="equipment-option-uses">{item.uses}</span>
          </label>
          <button className="text-link equipment-guide-link" type="button" onClick={() => setGuide(item)}
            aria-label={'View guide for '+item.name}>View guide <ArrowUpRight size={14}/></button>
        </article>;
      })}
    </div>}
    {items?.length === 0 && <Empty title="No matching equipment"/>}
    {action.feedback}
    <div className="equipment-catalogue-footer">
      <span aria-live="polite">{checked.length} selected</span>
      <button type="button" className="button primary" disabled={!checked.length || !branchId || action.waiting || !!catalogue.error}
        onClick={async () => {
          if (await action.run(() => api.post('/equipment/catalogue/register',{catalogue_ids:checked,branch_id:branchId}),'Equipment registered')) close();
        }}>{action.waiting ? 'Adding equipment…' : 'Add selected equipment'}</button>
    </div>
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
