import {useState} from 'react';
import type {ComponentProps} from 'react';
import {api} from './state';
import {dateText,Dialog,FormDialog} from './ui';

type LoginSetup = {username:string;workspace:string;code:string;expires_at:string};
export type LoginSetupResult = {login_setup?:LoginSetup};

export function AccountSetupForm(props: Omit<ComponentProps<typeof FormDialog<LoginSetupResult>>, 'onSaved'>) {
  const [setup,setSetup] = useState<LoginSetup>();
  if (setup) return <Dialog title="First sign-in details" onClose={props.onClose}>
    <div className="dialog-form">
      <p>Give these details privately to the account holder after confirming their identity. The setup code works once.</p>
      <dl className="profile-facts">
        <div><dt>Mobile number</dt><dd>{setup.username}</dd></div>
        <div><dt>Workspace code</dt><dd>{setup.workspace}</dd></div>
        <div><dt>Temporary password</dt><dd>12345</dd></div>
        <div><dt>Setup code</dt><dd><code>{setup.code}</code></dd></div>
        <div><dt>Expires</dt><dd>{dateText(setup.expires_at)}</dd></div>
      </dl>
      <p>On the sign-in screen, choose <strong>Use a setup code</strong>. The account holder will then choose a new password.</p>
      <div className="dialog-actions"><button className="button primary" onClick={props.onClose}>Done</button></div>
    </div>
  </Dialog>;
  return <FormDialog {...props} onSaved={result => {
    if (result.login_setup) setSetup(result.login_setup);
    else props.onClose();
  }}/>;
}

export function ResetMobileSignIn({endpoint,phone,close}: {endpoint:string;phone?:string|null;close:()=>void}) {
  return <AccountSetupForm title="Set up mobile sign-in" submit="Issue setup code" onClose={close} fields={[
    {name:'phone',label:'Mobile number',type:'tel',initial:phone ?? undefined,
      hint:'Confirm this number with the account holder. Issuing a code replaces their current sign-in details.'},
  ]} onSave={values => api.post<LoginSetupResult>(endpoint,values)}/>;
}
