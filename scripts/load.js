// Run against an isolated demo tenant whose test member has an active membership.
import http from 'k6/http';
import {check,sleep} from 'k6';

const base = __ENV.FORMLINE_URL || 'http://127.0.0.1:8080';
export const options = {
  scenarios:{
    dashboard:{executor:'constant-vus',vus:4,duration:'30s',exec:'dashboard'},
    search:{executor:'constant-vus',vus:4,duration:'30s',exec:'search'},
    attendance:{executor:'shared-iterations',vus:1,iterations:12,exec:'attendance'},
  },
  thresholds:{http_req_failed:['rate<0.02'],http_req_duration:['p(95)<1000']},
};

function login(username,password) {
  const response = http.post(base+'/api/v1/auth/login',JSON.stringify({username,password,tenant:__ENV.FORMLINE_WORKSPACE || 'elite-fitness'}),
    {headers:{'Content-Type':'application/json','X-Formline-Client':'native'}});
  if (response.status !== 200) throw new Error('Load-test account login failed');
  return {headers:{Authorization:'Bearer '+response.json('access_token'),'Content-Type':'application/json'}};
}

export function setup() {
  return {
    owner:login(__ENV.FORMLINE_OWNER || 'owner',__ENV.FORMLINE_OWNER_PASSWORD || '12345'),
    member:login(__ENV.FORMLINE_MEMBER || 'customer',__ENV.FORMLINE_MEMBER_PASSWORD || '12345'),
  };
}

export function dashboard({owner}) {
  check(http.get(base+'/api/v1/dashboard?days=14',owner),{'dashboard loaded':r=>r.status===200});sleep(.35);
}

export function search({owner}) {
  check(http.get(base+'/api/v1/members?q=ma&limit=20',owner),{'search loaded':r=>r.status===200});sleep(.35);
}

export function attendance({member}) {
  check(http.post(base+'/api/v1/attendance/check-in','{}',member),{'checked in':r=>r.status===201});sleep(.2);
  check(http.post(base+'/api/v1/attendance/check-out','{}',member),{'checked out':r=>r.status===200});sleep(.2);
}

