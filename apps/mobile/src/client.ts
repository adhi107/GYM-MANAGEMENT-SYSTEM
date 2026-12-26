import * as SecureStore from 'expo-secure-store';
import {makeApi} from '@formline/api-client';
import type {Session} from '@formline/shared-types';

let session: Session | null = null;
let onChange: (value:Session|null)=>void = () => {};
export const tokenKey = 'formline.refresh';
export const authKey = 'formline.biometrics';
const endpoint = process.env.EXPO_PUBLIC_FORMLINE_API || 'http://10.0.2.2:8000/api/v1';
export const assetUri = (path:string) => endpoint.replace(/\/api\/v1\/?$/,'') + path;
export const watchSession = (handler:(value:Session|null)=>void) => {onChange = handler;};
export const api = makeApi(endpoint,'native',() => session,async next => {
  if (next?.refresh_token) await SecureStore.setItemAsync(tokenKey,next.refresh_token);
  else await SecureStore.deleteItemAsync(tokenKey);
  session = next;
  onChange(next);
});
export function updateIdentity(value:Session) {
  session = value;
  onChange(value);
}

