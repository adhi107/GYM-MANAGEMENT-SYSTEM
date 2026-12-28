import {test,expect} from '@playwright/test';
import type {Page} from '@playwright/test';
import {mkdirSync} from 'node:fs';

const temp = 'Temporary passphrase 84!';
const permanent = 'Fresh passphrase 452!';
const api = '/api/v1';

async function demo(page:Page, role:string) {
  await page.goto('/?signin=1',{waitUntil:'commit'});
  await page.getByRole('button',{name:role,exact:true}).click();
  await expect(page.getByRole('navigation',{name:'Main navigation'})).toBeVisible();
}

async function login(page:Page,username:string,password:string,workspace?:string,setupCode?:string) {
  await page.goto('/?signin=1',{waitUntil:'commit'});
  await page.getByLabel('Mobile number, username or email').fill(username);
  await page.getByLabel('Password',{exact:true}).fill(password);
  if (workspace) {
    await page.getByRole('button',{name:'Use workspace code'}).click();
    await page.getByLabel('Workspace code',{exact:true}).fill(workspace);
  }
  if (setupCode) {
    await page.getByRole('button',{name:'Use a setup code'}).click();
    await page.getByLabel('Setup code',{exact:true}).fill(setupCode);
  }
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
}

async function changeTemporary(page:Page,current = temp) {
  const gate = page.getByRole('dialog',{name:'Change temporary password'});
  await gate.getByLabel('Temporary password').fill(current);
  await gate.getByLabel('New password').fill(permanent);
  await gate.getByRole('button',{name:'Change password',exact:true}).click();
  await expect(gate).toBeHidden();
}

async function readSetupCode(page:Page) {
  const details = page.getByRole('dialog',{name:'First sign-in details'});
  const code = await details.locator('code').innerText();
  await details.getByRole('button',{name:'Done',exact:true}).click();
  return code;
}

test('gym provisioning and complete role-based operating flow',async ({browser,baseURL}) => {
  test.setTimeout(180_000);
  const workspace = 'gym-'+Date.now();
  const admin = await browser.newPage({baseURL});
  await demo(admin,'Super admin');
  await admin.getByRole('button',{name:'Create gym',exact:true}).click();
  const provision = admin.getByRole('dialog',{name:'Create gym workspace'});
  await provision.getByLabel('Gym name').fill('Verification '+workspace);
  await provision.getByLabel('Workspace code').fill(workspace);
  await provision.getByLabel('Owner full name').fill('New Owner');
  await provision.getByLabel('Owner mobile number').fill('9876500001');
  await provision.getByLabel('Subscription plan').selectOption({label:'Professional'});
  await provision.getByRole('button',{name:'Create gym',exact:true}).click();
  const ownerCode = await readSetupCode(admin);
  await admin.getByLabel('Search gyms').fill(workspace);
  await admin.getByRole('row').filter({hasText:workspace}).getByRole('button',{name:'Manage'}).click();
  const gymSettings = admin.getByRole('dialog',{name:'Verification '+workspace});
  await expect(gymSettings.getByRole('checkbox',{name:'Progress',exact:true})).toBeChecked();
  await gymSettings.getByRole('checkbox',{name:'Progress',exact:true}).click();
  await expect(gymSettings.getByRole('checkbox',{name:'Progress',exact:true})).not.toBeChecked();
  await gymSettings.getByRole('checkbox',{name:'Progress',exact:true}).click();
  await expect(gymSettings.getByRole('checkbox',{name:'Progress',exact:true})).toBeChecked();

  const owner = await browser.newPage({baseURL});
  await login(owner,'9876500001','12345',workspace,ownerCode);
  await changeTemporary(owner,'12345');
  await owner.getByRole('link',{name:'Memberships',exact:true}).click();
  await owner.getByRole('button',{name:'Create plan'}).click();
  let dialog = owner.getByRole('dialog');
  await dialog.getByLabel('Plan name').fill('Verification 30-day plan');
  await dialog.getByLabel('Amount (INR)').fill('1234.50');
  await dialog.getByRole('button',{name:'Save changes'}).click();
  await expect(dialog).toBeHidden();
  await owner.getByRole('link',{name:'Members',exact:true}).click();
  await owner.getByRole('button',{name:'Add member'}).click();
  dialog = owner.getByRole('dialog');
  await dialog.getByLabel('Full name').fill('Verification Member');
  await dialog.getByLabel('Email').fill('verification@example.test');
  await dialog.getByLabel('Joining weight (kg)').fill('80');
  await dialog.getByLabel('Phone',{exact:true}).fill('9876500002');
  await dialog.getByLabel('Member consents to staff viewing progress').check();
  await dialog.getByRole('button',{name:'Save changes'}).click();
  const memberCode = await readSetupCode(owner);
  await expect(dialog).toBeHidden();
  await expect(owner.getByRole('row').filter({hasText:'Verification Member'})).toBeVisible();
  await owner.getByRole('link',{name:'Memberships',exact:true}).click();
  await owner.getByRole('button',{name:'Assign membership'}).click();
  dialog = owner.getByRole('dialog');
  await dialog.getByLabel('Member',{exact:true}).selectOption({label:'Verification Member'});
  const planSelect = dialog.getByLabel('Membership plan');
  const planId = await planSelect.locator('option').filter({hasText:'Verification 30-day plan'}).getAttribute('value');
  await planSelect.selectOption(planId!);
  await dialog.getByRole('button',{name:'Save changes'}).click();
  await expect(dialog).toBeHidden();

  await owner.getByRole('button',{name:'Plans & pricing',exact:true}).click();
  await owner.getByRole('button',{name:'Edit plan & pricing for Verification 30-day plan',exact:true}).click();
  const pricing = owner.getByRole('dialog',{name:'Edit plan & pricing'});
  await expect(pricing.getByLabel('Membership price (INR)')).toHaveValue('1234.5');
  await pricing.getByLabel('Membership price (INR)').fill('1299.50');
  await pricing.getByLabel('Joining fee (INR)').fill('50');
  await expect(pricing.locator('output')).toHaveText('₹1,349.50');
  await pricing.getByRole('button',{name:'Save changes'}).click();
  await expect(pricing).toBeHidden();
  await owner.getByRole('button',{name:'Price history for Verification 30-day plan',exact:true}).click();
  const history = owner.getByRole('dialog',{name:'Plan price history'});
  await expect(history.getByRole('cell',{name:/₹1,234.50 .* ₹1,299.50/})).toBeVisible();
  await history.getByRole('button',{name:'Close dialog'}).click();
  const publicPlans = await owner.request.get(api+'/public/'+workspace);
  expect((await publicPlans.json()).plans).toContainEqual(expect.objectContaining({id:planId,price_minor:129950,joining_fee_minor:5000}));

  const member = await browser.newPage({baseURL});
  await login(member,'9876500002','12345',workspace,memberCode);
  await changeTemporary(member,'12345');
  await expect(member.getByText('Verification 30-day plan',{exact:true})).toBeVisible();
  await member.getByRole('link',{name:'Attendance',exact:true}).click();
  await member.getByRole('button',{name:'Check in',exact:true}).click();
  await expect(member.getByRole('heading',{name:'Session in progress'})).toBeVisible();
  await member.getByRole('link',{name:'Workouts',exact:true}).click();
  await member.getByRole('button',{name:'Log workout'}).click();
  dialog = member.getByRole('dialog');
  await dialog.getByLabel('Exercise or session').fill('Verification strength session');
  await dialog.getByRole('button',{name:'Save changes'}).click();
  await expect(dialog).toBeHidden();
  await member.getByRole('link',{name:'Workout history',exact:true}).click();
  await expect(member.getByText('Verification strength session')).toBeVisible();
  await member.getByRole('link',{name:'Attendance',exact:true}).click();
  await member.getByRole('button',{name:'Check out',exact:true}).click();
  await expect(member.getByRole('table').getByText('Complete',{exact:true})).toBeVisible();
  await member.getByRole('link',{name:'Progress',exact:true}).click();
  await member.getByRole('button',{name:'Add measurement'}).click();
  dialog = member.getByRole('dialog');
  await dialog.getByLabel('Measured value').fill('79.2');
  await dialog.getByRole('button',{name:'Save changes'}).click();
  await expect(dialog).toBeHidden();
  await expect(member.getByText('80 kg',{exact:true})).toBeVisible();
  await expect(member.getByRole('cell',{name:'79.2 kg'})).toBeVisible();

  await owner.getByRole('link',{name:'Attendance',exact:true}).click();
  await expect(owner.getByRole('row').filter({hasText:'Verification Member'})).toContainText('Complete');
  await owner.getByRole('link',{name:'Finances',exact:true}).click();
  await owner.getByRole('button',{name:'Record payment'}).click();
  dialog = owner.getByRole('dialog');
  await dialog.getByLabel('Member',{exact:true}).selectOption({label:'Verification Member'});
  await dialog.getByLabel('Description').fill('Verification collection');
  await dialog.getByLabel('Amount (INR)').fill('1234.50');
  await dialog.getByRole('button',{name:'Save changes'}).click();
  await expect(dialog).toBeHidden();
  await expect(owner.getByText('Verification collection')).toBeVisible();
  await owner.getByRole('button',{name:'Record expense'}).click();
  dialog = owner.getByRole('dialog');
  await dialog.getByLabel('Description').fill('Verification utilities');
  await dialog.getByLabel('Category').fill('Utilities');
  await dialog.getByLabel('Amount (INR)').fill('10.25');
  await dialog.getByRole('button',{name:'Record expense',exact:true}).click();
  await expect(dialog).toBeHidden();
  await expect(owner.getByText('₹1,224.25',{exact:true})).toBeVisible();

  await owner.getByRole('link',{name:'Overview',exact:true}).click();
  await owner.getByRole('link',{name:/Expenses this month/}).click();
  await expect(owner.getByRole('heading',{name:'Expense ledger'})).toBeVisible();
  await expect(owner.getByRole('button',{name:'Verification utilities'})).toBeVisible();
  await owner.getByRole('link',{name:'Members',exact:true}).click();
  await owner.getByRole('link',{name:'View profile for Verification Member'}).click();
  await owner.getByRole('button',{name:'Deactivate member',exact:true}).click();
  await owner.getByRole('dialog').getByRole('button',{name:'Deactivate member',exact:true}).click();
  await expect(owner.getByRole('button',{name:'Reactivate member',exact:true})).toBeVisible();
  await owner.getByRole('button',{name:'Reactivate member',exact:true}).click();
  await owner.getByRole('dialog').getByRole('button',{name:'Reactivate member',exact:true}).click();
  await expect(owner.getByRole('button',{name:'Deactivate member',exact:true})).toBeVisible();
  await owner.getByRole('link',{name:'Training',exact:true}).click();
  await owner.getByRole('link',{name:'Assign from the library'}).click();
  await owner.getByRole('article').filter({hasText:'Full Body Foundations'}).getByRole('button',{name:'Assign',exact:true}).click();
  await owner.getByRole('dialog').getByRole('button',{name:'Assign to 1 member'}).click();
  await expect(owner.getByRole('dialog')).toBeHidden();
  await owner.getByRole('link',{name:'Member training',exact:true}).click();
  const assigned = owner.getByRole('article').filter({hasText:'Full Body Foundations'});
  await assigned.getByRole('button',{name:'Edit',exact:true}).click();
  const workoutEdit = owner.getByRole('dialog',{name:'Edit assigned workout'});
  await workoutEdit.getByLabel('Workout name').fill('Updated Full Body Foundations');
  await workoutEdit.getByRole('button',{name:'Save workout changes'}).click();
  await expect(workoutEdit).toBeHidden();
  await expect(assigned).toContainText('Update starts');
  await login(member,'9876500002',permanent,workspace);
  await expect(member.getByRole('navigation',{name:'Main navigation'})).toBeVisible();
  await member.getByRole('link',{name:'Workouts',exact:true}).click();
  await expect(member.getByRole('heading',{name:'Daily workout schedule'})).toBeVisible();
  const workout = member.getByRole('article').filter({hasText:'Full Body Foundations'}).filter({has:member.getByRole('button',{name:'Mark complete'})});
  await workout.getByRole('checkbox').first().click();
  await expect(workout.getByText(/1 of .* exercises done/)).toBeVisible();
  await workout.getByRole('button',{name:'Mark complete'}).click();
  await member.getByRole('dialog').getByRole('button',{name:'Save workout'}).click();
  await expect(member.getByRole('progressbar',{name:'Scheduled workout completion'})).toHaveAttribute('value','1');
  await member.getByRole('link',{name:'Workout history',exact:true}).click();
  await expect(member.getByRole('table').getByText('Full Body Foundations',{exact:true})).toBeVisible();
  await member.getByRole('link',{name:'Progress',exact:true}).click();

  const toggle = gymSettings.getByRole('checkbox',{name:'Progress',exact:true});
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(member.getByRole('link',{name:'Progress',exact:true})).toHaveCount(0,{timeout:15000});
  await expect(member.getByText('This module is unavailable')).toBeVisible();
  const response = await member.request.post(api+'/auth/login',{
    headers:{'X-Formline-Client':'native'},data:{username:'9876500002',password:permanent,tenant:workspace},
  });
  expect(response.ok()).toBeTruthy();
  const token = (await response.json()).access_token;
  const blocked = await member.request.get(api+'/progress',{headers:{Authorization:'Bearer '+token}});
  expect(blocked.status()).toBe(403);
  await Promise.all([admin.close(),owner.close(),member.close()]);
});

test('super admin manages a tenant logo, member counts, and public catalogue',async ({browser,baseURL}) => {
  const admin = await browser.newPage({baseURL,viewport:{width:1280,height:840}});
  const slug = 'admin-gym-'+Date.now();
  const name = 'Admin test gym '+slug.slice(-5);
  const native = {'X-Formline-Client':'native'};
  const signIn = await admin.request.post(api+'/auth/login',{headers:native,data:{username:'superadmin',password:'12345'}});
  expect(signIn.ok()).toBeTruthy();
  const headers = {Authorization:'Bearer '+(await signIn.json()).access_token};
  const created = await admin.request.post(api+'/platform/tenants',{headers,data:{
    name,slug,owner_name:'Test owner',owner_username:'branding-owner',owner_password:temp,plan_id:'professional',
  }});
  expect(created.status()).toBe(201);
  const owner = await admin.request.post(api+'/auth/login',{
    headers:native,data:{username:'branding-owner',password:temp,tenant:slug},
  });
  expect(owner.ok()).toBeTruthy();
  const ownerHeaders = {Authorization:'Bearer '+(await owner.json()).access_token};
  expect((await admin.request.post(api+'/auth/password',{headers:{...native,...ownerHeaders},data:{current:temp,password:permanent}})).ok()).toBeTruthy();
  expect((await admin.request.post(api+'/members',{headers:ownerHeaders,data:{name:'Tenant test member',status:'trial'}})).status()).toBe(201);
  await demo(admin,'Super admin');
  await admin.getByRole('link',{name:'Gyms',exact:true}).click();
  await admin.getByLabel('Search gyms').fill(slug);
  const row = admin.getByRole('row').filter({hasText:slug});
  await expect(row.getByRole('link',{name:/1 \/ 2,000/})).toBeVisible();
  await row.getByRole('button',{name:'Manage',exact:true}).click();
  const gym = admin.getByRole('dialog',{name,exact:true});
  await gym.getByRole('button',{name:'Members',exact:true}).click();
  await expect(gym.getByRole('cell',{name:'Tenant test member'})).toBeVisible();
  await gym.getByRole('button',{name:'Branding',exact:true}).click();
  await gym.locator('input[type=file]').setInputFiles('frontend/public/fitness-zone-attili-logo.jpg');
  await gym.getByRole('button',{name:'Upload logo',exact:true}).click();
  await expect(gym.locator('.tenant-brand-preview img')).toHaveAttribute('src',new RegExp('/public/'+slug+'/logo/'));
  await gym.getByRole('button',{name:'Membership catalogue',exact:true}).click();
  await gym.getByRole('button',{name:'Create membership plan'}).click();
  const plan = admin.getByRole('dialog',{name:'Create gym membership plan'});
  await plan.getByLabel('Plan name').fill('Tenant-only 30-day plan');
  await plan.getByLabel('Price (INR)',{exact:true}).fill('1499');
  await plan.getByRole('button',{name:'Save plan'}).click();
  await expect(plan).toBeHidden();
  await expect(gym.getByRole('cell',{name:'Tenant-only 30-day plan',exact:true})).toBeVisible();
  const catalogue = '/?gym='+slug+'#memberships';
  await expect(gym.getByRole('link',{name:'View public membership page'})).toHaveAttribute('href',catalogue);
  await expect(gym.getByRole('button',{name:'Import membership plans'})).toBeVisible();
  const visitor = await browser.newPage({baseURL,viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await visitor.goto('/#memberships');
  await expect(visitor.getByRole('heading',{name:'Only Strength Membership'})).toBeVisible();
  await visitor.getByRole('button',{name:'Change gym'}).click();
  const chooser = visitor.getByRole('dialog',{name:'Choose a gym'});
  await chooser.getByLabel('Search by gym name or workspace code').fill(name.toUpperCase());
  await chooser.getByRole('link',{name:new RegExp(name)}).click();
  await expect(visitor).toHaveURL(new URL(catalogue,baseURL).href);
  await expect(visitor.getByRole('heading',{name:'Tenant-only 30-day plan'})).toBeVisible();
  await expect(visitor.getByRole('heading',{name:'Only Strength Membership'})).toHaveCount(0);
  const brand = visitor.getByRole('banner').getByRole('link',{name:name+' home'});
  await expect(brand.locator('img')).toHaveAttribute('src',new RegExp('/public/'+slug+'/logo/'));
  expect(await brand.locator('img').evaluate((image:HTMLImageElement) => image.decode().then(() => image.naturalWidth))).toBeGreaterThan(0);
  await visitor.getByRole('article',{name:'Tenant-only 30-day plan'}).getByRole('link',{name:'Select plan'}).click();
  await expect(visitor).toHaveURL(new RegExp('gym='+slug+'&plan='));
  await expect(visitor.getByRole('heading',{name:'Membership checkout'})).toBeVisible();
  await expect(visitor.getByRole('link',{name:'Back to membership plans'})).toHaveAttribute('href',catalogue);
  await visitor.getByLabel('Full name').fill('Multi-gym checkout visitor');
  await visitor.getByLabel('Email or phone').fill('multi-gym@example.test');
  await visitor.getByRole('button',{name:'Request membership'}).click();
  await expect(visitor.getByRole('heading',{name:'Request received'})).toBeVisible();
  const requests = await admin.request.get(api+'/membership-requests',{headers:ownerHeaders});
  expect(requests.ok()).toBeTruthy();
  expect((await requests.json()).items).toEqual(expect.arrayContaining([expect.objectContaining({name:'Multi-gym checkout visitor'})]));
  await visitor.getByRole('link',{name:'Back to membership plans'}).click();
  await visitor.getByRole('button',{name:'Change gym'}).click();
  await chooser.getByLabel('Search by gym name or workspace code').fill('fitness-zone-attili');
  await chooser.getByRole('link',{name:/Fitness Zone Attili/}).click();
  await expect(visitor.getByRole('heading',{name:'Only Strength Membership'})).toBeVisible();
  await expect(visitor.getByRole('heading',{name:'Tenant-only 30-day plan'})).toHaveCount(0);
  await gym.getByRole('button',{name:'Activity',exact:true}).click();
  await expect(gym.getByRole('cell',{name:'branding logo uploaded'})).toBeVisible();
  mkdirSync('.cache/screenshots',{recursive:true});
  await admin.screenshot({path:'.cache/screenshots/platform-tenant-controls.png'});
  await Promise.all([admin.close(),visitor.close()]);
});

test('gym owner can review a flyer draft and publish an edited offer',async ({page}) => {
  await demo(page,'Gym owner');
  await page.getByRole('link',{name:'Memberships',exact:true}).click();
  await page.getByRole('button',{name:'Import membership plans'}).click();
  const name = 'Evening Strength '+Date.now();
  const upload = page.getByRole('dialog',{name:'Import membership plans'});
  await upload.getByLabel('Membership flyer or price list').setInputFiles({
    name:'gym-rates.csv',mimeType:'text/csv',
    buffer:Buffer.from('Plan name,Duration,Price,Offer\n'+name+',3 months,1800,Introductory rate\n'),
  });
  await upload.getByRole('button',{name:'Extract plans'}).click();
  const review = page.getByRole('dialog',{name:'Review imported plans'});
  await expect(review.getByLabel('Price (INR)',{exact:true})).toHaveValue('1800');
  await review.getByLabel('Price (INR)',{exact:true}).fill('1499');
  await review.getByLabel('Public offer').fill('December training offer');
  await review.getByRole('button',{name:'Publish 1 plan'}).click();
  await expect(review).toBeHidden();
  await page.goto('/?gym=elite-fitness#memberships');
  const plan = page.getByRole('article',{name,exact:true});
  await expect(plan.getByText('December training offer')).toBeVisible();
  await expect(plan.getByText('₹1,499',{exact:true})).toBeVisible();
  await expect(plan.getByText('3 months',{exact:true})).toBeVisible();
  await expect(page.getByText('Some membership details may be out of date', {exact:false})).toHaveCount(0);
});

test('trainer assigns a meal plan and a group class to a member on a phone',async ({browser,baseURL}) => {
  const trainer = await browser.newPage({baseURL});
  const member = await browser.newPage({baseURL,viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const id = Date.now();
  const planName = 'Test meal plan '+id;
  const className = 'Test group circuit '+id;
  const memberName = 'Planning Member '+id;
  const username = 'planning-'+id;
  const demoApiLogin = (username:string) => trainer.request.post(api+'/auth/login',{
    headers:{'X-Formline-Client':'native'},data:{username,password:'12345',tenant:'elite-fitness'},
  }).then(response => response.json());
  const [ownerSession,trainerSession] = await Promise.all([demoApiLogin('owner'),demoApiLogin('trainer')]);
  const enrollment = await trainer.request.post(api+'/members',{
    headers:{Authorization:'Bearer '+ownerSession.access_token},
    data:{name:memberName,username,password:temp,trainer_id:trainerSession.user.id},
  });
  expect(enrollment.status()).toBe(201);
  await login(trainer,'trainer','12345','elite-fitness');
  await trainer.getByRole('link',{name:'Nutrition',exact:true}).click();
  await trainer.getByRole('button',{name:'Create meal plan'}).click();
  let dialog = trainer.getByRole('dialog');
  await dialog.getByLabel('Plan name').fill(planName);
  await dialog.getByLabel('Repeat cycle').selectOption('weekly');
  await dialog.getByRole('button',{name:'Add meal'}).click();
  await dialog.getByLabel('Meal name').fill('Oats and fruit');
  await dialog.getByRole('button',{name:'Choose food',exact:true}).click();
  const foods = trainer.getByRole('dialog',{name:'Choose a food and portion'});
  await foods.getByLabel('Food name').fill('Bananas, raw');
  await foods.getByRole('button',{name:'Search',exact:true}).click();
  await foods.getByRole('button',{name:/^Bananas, raw.*SR Legacy/i}).first().click();
  await foods.getByRole('button',{name:'250 g',exact:true}).click();
  await foods.getByRole('button',{name:'Add selected food'}).click();
  await dialog.getByRole('button',{name:'Save meal plan'}).click();
  await expect(dialog).toBeHidden();
  const planCard = trainer.getByRole('article').filter({hasText:planName});
  await planCard.getByRole('button',{name:'Assign',exact:true}).click();
  await dialog.getByLabel('Search members').fill(memberName);
  await dialog.getByRole('checkbox',{name:memberName}).check();
  const today = await dialog.getByLabel('Start date').inputValue();
  await dialog.getByLabel('End date').fill(today);
  await dialog.getByRole('button',{name:'Assign to 1 member'}).click();
  await expect(dialog).toBeHidden();

  await trainer.getByRole('link',{name:'Group classes',exact:true}).click();
  await trainer.getByRole('button',{name:'Schedule class',exact:true}).click();
  dialog = trainer.getByRole('dialog',{name:'Schedule group class'});
  await dialog.getByLabel('Class name').fill(className);
  await dialog.getByLabel('Instructor').fill('Test trainer');
  const start = new Date(Date.now()+2*60*60_000);
  const deviceTime = await trainer.evaluate(iso => {
    const date = new Date(iso);
    return new Date(date.getTime()-date.getTimezoneOffset()*60_000).toISOString().slice(0,16);
  },start.toISOString());
  await dialog.getByLabel('Start time').fill(deviceTime);
  await dialog.getByLabel('Search members').fill(memberName);
  await dialog.getByRole('checkbox',{name:memberName}).check();
  await dialog.getByRole('checkbox',{name:'Only selected members can see and book this class'}).check();
  await dialog.getByRole('button',{name:'Schedule class'}).click();
  await expect(dialog).toBeHidden();
  const classCard = trainer.getByRole('article').filter({hasText:className});
  await expect(classCard.locator('.class-countdown')).toContainText('Starts in');

  await login(member,username,temp,'elite-fitness');
  await changeTemporary(member);
  await member.getByRole('button',{name:'Notifications',exact:true}).click();
  let inbox = member.getByRole('dialog',{name:'Notifications'});
  await inbox.locator('.feature-row').filter({hasText:className}).getByRole('link',{name:'Open details'}).click();
  const classDetails = member.getByRole('dialog',{name:className});
  await expect(classDetails.locator('.class-countdown')).toContainText('Starts in');
  await expect(classDetails.getByRole('button',{name:'Cancel booking'})).toBeVisible();
  await classDetails.getByRole('button',{name:'Close dialog'}).click();
  await member.getByRole('button',{name:'Notifications',exact:true}).click();
  inbox = member.getByRole('dialog',{name:'Notifications'});
  await inbox.locator('.feature-row').filter({hasText:planName}).getByRole('link',{name:'Open details'}).click();
  await expect(member.getByRole('heading',{name:planName})).toBeVisible();
  await member.getByRole('button',{name:'Mark complete',exact:true}).click();
  await expect(member.getByText('Meal completed',{exact:true})).toBeVisible();
  await expect(member.getByText(/Bananas, raw.*250 g/i)).toBeVisible();
  expect(await member.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  mkdirSync('.cache/screenshots',{recursive:true});
  await member.screenshot({path:'.cache/screenshots/member-nutrition-phone.png',fullPage:true});
  await Promise.all([trainer.close(),member.close()]);
});

test('scoped demo sign-in opens the selected workspace and starter meals can be edited',async ({page}) => {
  await page.goto('/?workspace=fitness-zone-attili');
  const shortcuts = page.getByRole('region',{name:'Try a demo account'});
  await expect(shortcuts.getByRole('button',{name:'Fitness Zone owner',exact:true})).toBeVisible();
  mkdirSync('.cache/screenshots',{recursive:true});
  await page.getByRole('button',{name:'Fitness Zone owner',exact:true}).screenshot({path:'.cache/screenshots/demo-shortcut.png'});
  await shortcuts.getByRole('button',{name:'Trainer',exact:true}).click();
  await expect(page).toHaveURL(/workspace=elite-fitness#overview$/);
  await page.getByRole('link',{name:'Nutrition',exact:true}).click();
  const starter = page.getByRole('article').filter({hasText:'Everyday vegetarian meals'});
  await starter.getByRole('button',{name:'Edit',exact:true}).click();
  const dialog = page.getByRole('dialog',{name:'Edit meal plan'});
  const note = 'Gym starter template edited '+Date.now();
  await dialog.getByLabel('Plan notes').fill(note);
  await dialog.getByRole('button',{name:'Save meal plan'}).click();
  await expect(dialog).toBeHidden();
  await starter.getByRole('button',{name:'Preview Everyday vegetarian meals'}).click();
  await expect(page.getByRole('dialog')).toContainText(note);
  await page.getByRole('dialog').getByRole('button',{name:'Close dialog'}).click();
  await page.screenshot({path:'.cache/screenshots/trainer-nutrition.png'});
});

test('phone attendance advances pages and resets filters',async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await login(page,'customer','12345','elite-fitness');
  await page.getByRole('navigation',{name:'Mobile navigation'}).getByRole('link',{name:'Check-in'}).click();
  const pager = page.getByRole('navigation',{name:'Attendance history pagination'});
  await expect(pager.getByRole('status')).toHaveText(/^1–10 of /);
  const first = await page.locator('.attendance-card').first().innerText();
  await pager.getByRole('button',{name:'Next page'}).click();
  await expect(pager.getByRole('status')).toHaveText(/^11–/);
  await expect(page.locator('.attendance-card').first()).not.toHaveText(first);
  await pager.getByLabel('Attendance history per page').selectOption('25');
  await expect(pager.getByRole('status')).toHaveText(/^1–/);
  await page.getByLabel('Visit status').selectOption('inside');
  await expect(page.getByText('No attendance recorded')).toBeVisible();
  await expect(pager).toHaveCount(0);
});

test('phone sign-in links back to the selected gym membership catalogue',async ({page}) => {
  await page.setViewportSize({width:350,height:760});
  await page.goto('/?workspace=fitness-zone-attili');
  const back = page.getByRole('link',{name:'Back to membership plans'});
  await expect(back).toBeInViewport();
  await back.click();
  await expect(page).toHaveURL(/gym=fitness-zone-attili#memberships$/);
  await expect(page.getByRole('heading',{name:'Membership plans',exact:true})).toBeVisible();
});

test('desktop, tablet, and phone layouts',async ({page}) => {
  mkdirSync('.cache/verification',{recursive:true});
  await page.setViewportSize({width:1440,height:1000});
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'About the gym'})).toBeVisible();
  await expect(page.getByLabel('Mobile number, username or email')).toHaveCount(0);
  await page.getByRole('navigation',{name:'Website'}).getByRole('link',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Welcome back'})).toBeVisible();
  await page.screenshot({path:'.cache/verification/login-desktop.png',animations:'disabled'});
  await page.getByRole('button',{name:'Gym owner',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Attendance trend'})).toBeVisible();
  await page.screenshot({path:'.cache/verification/owner-desktop.png',fullPage:true,animations:'disabled'});
  await page.setViewportSize({width:820,height:1180});
  await expect(page.getByRole('button',{name:'Open navigation'})).toBeVisible();
  await page.screenshot({path:'.cache/verification/owner-tablet.png',fullPage:true,animations:'disabled'});
  await page.setViewportSize({width:390,height:844});
  await expect(page.getByRole('heading',{name:'Overview',exact:true})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({path:'.cache/verification/owner-phone.png',animations:'disabled'});
  await page.getByRole('navigation',{name:'Mobile navigation'}).getByRole('link',{name:'Members',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Member directory'})).toBeVisible();
});


test('members can compare food portions and calculate adult BMI',async ({page}) => {
  await demo(page,'Member');
  await page.getByRole('link',{name:'Nutrition & BMI',exact:true}).click();
  await page.getByLabel('Food name').fill('icecream');
  await page.getByRole('button',{name:'Search',exact:true}).click();
  await expect(page.getByRole('button',{name:/^Ice cream/i}).first()).toBeVisible();
  await page.getByLabel('Food name').fill('apples raw with skin');
  await page.getByRole('button',{name:'Search',exact:true}).click();
  await page.getByRole('button',{name:/^Apples, raw, with skin.*Food Distribution Program.*SR Legacy/i}).click();
  const summary = page.getByLabel('Nutrients for 100 g');
  await expect(summary).toContainText('52 kcal');
  await page.getByRole('button',{name:'250 g',exact:true}).click();
  await expect(page.getByLabel('Nutrients for 250 g')).toContainText('130 kcal');
  await expect(page.getByLabel('Nutrients for 250 g')).toContainText('0.425 g');
  await page.getByRole('link',{name:'BMI calculator',exact:true}).click();
  await page.getByLabel('Height (cm)',{exact:true}).fill('180');
  await page.getByLabel('Weight (kg)',{exact:true}).fill('72');
  await page.getByRole('checkbox',{name:'I am 20 or older'}).check();
  await expect(page.getByRole('heading',{name:/BMI 22.22/})).toBeVisible();
  await expect(page.getByText('Within the healthy BMI range at this height.',{exact:true})).toBeVisible();
});

test('owners review imported meals and build a two-week workout',async ({page}) => {
  await demo(page,'Gym owner');
  await page.getByRole('link',{name:'Nutrition',exact:true}).click();
  await page.getByRole('button',{name:'Import plan',exact:true}).click();
  const importer = page.getByRole('dialog',{name:'Import a meal plan'});
  await importer.locator('input[type=file]').setInputFiles({
    name:'Imported breakfast.csv',mimeType:'text/csv',
    buffer:Buffer.from('Day,Meal,Food,Grams,FDC ID\n1,Breakfast,Bananas raw,100,173944'),
  });
  await importer.getByRole('button',{name:'Preview plan',exact:true}).click();
  await expect(importer.getByRole('table')).toContainText('89 kcal');
  await importer.getByRole('button',{name:'Review and edit plan'}).click();
  const editor = page.getByRole('dialog');
  await expect(editor.getByLabel('Plan name')).toHaveValue('Imported breakfast');
  await expect(editor.getByText('Bananas, raw',{exact:true})).toBeVisible();
  await editor.getByRole('button',{name:'Close dialog',exact:true}).click();

  await page.getByRole('link',{name:'Workouts',exact:true}).click();
  await page.getByRole('button',{name:'Create template',exact:true}).click();
  const workout = page.getByRole('dialog',{name:'Create workout template'});
  const name = `Two-week browser routine ${Date.now()}`;
  await workout.getByLabel('Template name').fill(name);
  await workout.getByRole('radio',{name:/^Two-week/}).check();
  await workout.getByLabel('Exercise name').fill('Walking');
  await workout.getByRole('button',{name:'Day 14 Rest',exact:true}).click();
  await workout.getByRole('button',{name:'Add exercise',exact:true}).click();
  await workout.getByLabel('Exercise name').fill('Glute bridge');
  await workout.getByRole('button',{name:'Save template',exact:true}).click();
  await expect(workout).toBeHidden();
  await page.getByLabel('Search templates').fill(name);
  await page.getByRole('article').filter({hasText:name}).getByRole('button',{name:'Assign',exact:true}).click();
  await page.getByLabel('Duration').selectOption('14');
  await expect(page.getByRole('dialog')).toContainText('2 training days and 12 rest days per rotation');
});

test('owners select equipment cards and keep their choices while reading a guide',async ({page}) => {
  await demo(page,'Fitness Zone owner');
  await page.getByRole('link',{name:'Gym services',exact:true}).click();
  await page.getByRole('link',{name:'Equipment',exact:true}).click();
  await page.getByRole('button',{name:'Add from catalogue',exact:true}).click();
  const catalogue = page.getByRole('dialog',{name:'Equipment catalogue'});
  await catalogue.getByRole('checkbox',{name:'Elliptical trainer',exact:true}).check();
  await catalogue.getByRole('checkbox',{name:'Treadmill',exact:true}).check();
  await catalogue.getByRole('button',{name:'View guide for Treadmill',exact:true}).click();
  const guide = page.getByRole('dialog',{name:'Treadmill',exact:true});
  await expect(guide.getByText('How to use it',{exact:true})).toBeVisible();
  await guide.getByRole('button',{name:'Back to equipment'}).click();
  await expect(catalogue.getByRole('checkbox',{name:'Treadmill',exact:true})).toBeChecked();
  await expect(catalogue.getByRole('checkbox',{name:'Elliptical trainer',exact:true})).toBeChecked();
  await catalogue.getByRole('button',{name:'Add selected equipment',exact:true}).click();
  await expect(catalogue).toBeHidden();
  await expect(page.getByRole('row').filter({hasText:'CAT-TREADMILL'})).toBeVisible();
  await expect(page.getByRole('row').filter({hasText:'CAT-ELLIPTICAL'})).toBeVisible();
});

test('phone sign-in stays within the viewport and supports thumb navigation',async ({page}) => {
  await page.setViewportSize({width:320,height:740});
  await page.goto('/?signin=1');
  const username = page.getByLabel('Mobile number, username or email');
  const password = page.getByLabel('Password',{exact:true});
  const signIn = page.getByRole('button',{name:'Sign in',exact:true});
  await expect(signIn).toBeVisible();
  await page.getByRole('button',{name:'Use workspace code'}).click();
  const workspace = page.getByLabel('Workspace code',{exact:true});
  await expect(workspace).toBeVisible();
  for (const width of [320,360,390]) {
    await page.setViewportSize({width,height:844});
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    for (const element of [username,password,workspace,signIn]) {
      const rect = await element.boundingBox();
      expect(rect).not.toBeNull();
      expect(rect!.x).toBeGreaterThanOrEqual(0);
      expect(rect!.x+rect!.width).toBeLessThanOrEqual(width);
    }
  }
  await page.getByRole('button',{name:'Show password'}).click();
  await expect(password).toHaveAttribute('type','text');
  await page.getByRole('button',{name:'Hide password'}).click();
  await page.getByRole('button',{name:'Hide workspace code'}).click();
  mkdirSync('.cache/verification',{recursive:true});
  await page.screenshot({path:'.cache/verification/login-phone.png',animations:'disabled'});
  await page.getByRole('button',{name:'Gym owner',exact:true}).click();
  const dock = page.getByRole('navigation',{name:'Mobile navigation'});
  await expect(dock.getByRole('link',{name:'Home'})).toHaveAttribute('aria-current','page');
  await dock.getByRole('link',{name:'Attendance'}).click();
  await expect(page.getByRole('heading',{name:'Attendance',exact:true})).toBeVisible();
  await expect(page.locator('.attendance-card').first()).toBeVisible();
  const topbar = page.getByRole('banner');
  await expect(topbar.getByText('Attendance',{exact:true})).toBeHidden();
  const clock = topbar.getByTestId('workspace-clock');
  await expect(clock).toHaveText(/^\d{2}:\d{2}:\d{2}$/);
  const initialTime = await clock.textContent();
  await expect(clock).not.toHaveText(initialTime!);
  for (const width of [320,360,390]) {
    await page.setViewportSize({width,height:844});
    const bounds = await clock.boundingBox();
    expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await dock.getByRole('button',{name:'More'}).click();
  const more = page.getByRole('dialog',{name:'More',exact:true});
  await expect(more.getByRole('link',{name:'Settings',exact:true})).toBeVisible();
  const sheet = await more.boundingBox();
  expect(sheet!.width).toBe(390);
  await expect.poll(() => more.evaluate(element => element.getBoundingClientRect().bottom)).toBeCloseTo(844,0);
  await page.screenshot({path:'.cache/verification/more-phone.png',animations:'disabled'});
  await page.keyboard.press('Escape');
  await expect(dock.getByRole('button',{name:'More'})).toHaveAttribute('aria-expanded','false');
  await dock.getByRole('button',{name:'More'}).click();
  await more.getByRole('link',{name:'Finances',exact:true}).click();
  await expect(more).toBeHidden();
  await expect(page.getByRole('heading',{name:'Finances',exact:true})).toBeVisible();
  await dock.getByRole('button',{name:'More'}).click();
  await more.getByRole('button',{name:'Light mode',exact:true}).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  await more.getByRole('button',{name:'Dark mode',exact:true}).click();
  await more.getByRole('button',{name:'Close dialog',exact:true}).click();
  await dock.getByRole('link',{name:'Home',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Overview',exact:true})).toHaveCount(1);
  await expect(topbar.getByText('Overview',{exact:true})).toBeHidden();
  await page.screenshot({path:'.cache/verification/overview-clock-phone.png',animations:'disabled'});
});

test('Fitness Zone plan checkout and owner decisions work at phone width',async ({page,browser,baseURL}) => {
  await page.setViewportSize({width:320,height:820});
  await page.goto('/',{waitUntil:'commit'});
  await expect(page.getByRole('heading',{name:'Fitness Zone Attili'})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole('link',{name:'View membership plans'}).click();
  const strength = page.getByRole('article',{name:'Only Strength Membership'});
  const cardio = page.getByRole('article',{name:'Cardio + Strength'});
  const personal = page.getByRole('article',{name:'Personal Training'});
  await expect(strength.getByText('₹899',{exact:true})).toBeVisible();
  const compare = page.getByRole('group',{name:'Compare plans by duration'});
  await compare.getByRole('button',{name:'3 months',exact:true}).click();
  await expect(strength.getByText('₹1,999',{exact:true})).toBeVisible();
  await expect(cardio.getByText('₹2,999',{exact:true})).toBeVisible();
  await expect(cardio.getByText(/Save ₹298 compared with monthly plan fees/)).toBeVisible();
  await compare.getByRole('button',{name:'All durations',exact:true}).click();
  await cardio.getByRole('button',{name:'3 months'}).click();
  await expect(cardio.getByText('₹2,999',{exact:true})).toBeVisible();
  await personal.getByRole('button',{name:'6 months'}).click();
  await expect(personal.getByText('₹9,999',{exact:true})).toBeVisible();
  mkdirSync('.cache/verification',{recursive:true});
  await page.screenshot({path:'.cache/verification/fitness-zone-mobile-plans.png',animations:'disabled'});

  const ticket = Date.now();
  await cardio.getByRole('link',{name:'Select plan'}).click();
  await expect(page.getByRole('heading',{name:'Membership checkout'})).toBeVisible();
  await expect(page.getByText('₹2,999',{exact:true}).last()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByLabel('Full name').fill('Checkout test ' + ticket);
  await page.getByLabel('Email or phone').fill('checkout-' + ticket + '@example.test');
  await page.getByRole('button',{name:'Request membership'}).click();
  await expect(page.getByRole('heading',{name:'Request received'})).toBeVisible();

  await page.getByRole('link',{name:'Back to membership plans'}).click();
  await strength.getByRole('link',{name:'Select plan'}).click();
  await page.getByLabel('Full name').fill('Reject test ' + ticket);
  await page.getByLabel('Email or phone').fill('reject-' + ticket + '@example.test');
  await page.getByRole('button',{name:'Request membership'}).click();
  await expect(page.getByRole('heading',{name:'Request received'})).toBeVisible();

  const owner = await browser.newPage({baseURL,viewport:{width:390,height:844}});
  await owner.goto('/',{waitUntil:'commit'});
  await owner.getByRole('navigation',{name:'Website'}).getByRole('link',{name:'Sign in',exact:true}).click();
  await owner.getByRole('button',{name:'Fitness Zone owner',exact:true}).click();
  const request = owner.getByRole('article').filter({has:owner.getByRole('heading',{name:'Checkout test ' + ticket,exact:true})});
  await request.getByRole('button',{name:'Approve',exact:true}).click();
  const approve = owner.getByRole('dialog',{name:'Approve membership'});
  const today = await approve.getByLabel('Membership start date').inputValue();
  const nextWeek = new Date(today + 'T00:00:00Z');
  nextWeek.setUTCDate(nextWeek.getUTCDate() + 7);
  await approve.getByLabel('Membership start date').fill(nextWeek.toISOString().slice(0,10));
  await approve.getByRole('button',{name:'Approve and schedule'}).click();
  await expect(approve).toBeHidden();
  const rejected = owner.getByRole('article').filter({has:owner.getByRole('heading',{name:'Reject test ' + ticket,exact:true})});
  await rejected.getByRole('button',{name:'Reject',exact:true}).click();
  const reject = owner.getByRole('dialog',{name:'Reject membership request'});
  await reject.getByLabel('Reason (optional)').fill('Requested a different term');
  await reject.getByRole('button',{name:'Reject request',exact:true}).click();
  await expect(reject).toBeHidden();
  await owner.getByRole('button',{name:'History',exact:true}).click();
  await expect(request.getByText('scheduled',{exact:true})).toBeVisible();
  await expect(request.getByText('Ends',{exact:true})).toBeVisible();
  await expect(rejected.getByText('rejected',{exact:true})).toBeVisible();
  expect(await owner.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await owner.close();
});

test('Fitness Zone cards are visible while the catalogue API is offline',async ({page}) => {
  await page.setViewportSize({width:320,height:820});
  await page.route('**/api/v1/public/fitness-zone-attili', route =>
    route.fulfill({status:502,json:{detail:'API unavailable'}}));
  await page.goto('/#memberships',{waitUntil:'commit'});
  const card = page.getByRole('article',{name:'Only Strength Membership'});
  await expect(card.getByText('₹899',{exact:true})).toBeVisible();
  await card.getByRole('button',{name:'6 months',exact:true}).click();
  await expect(card.getByText('₹3,499',{exact:true})).toBeVisible();
  await card.getByRole('link',{name:'Select plan'}).click();
  await expect(page.getByText('Checkout is temporarily unavailable.')).toBeVisible();
  await expect(page.getByRole('button',{name:'Request membership'})).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('member names open fee and attendance details on a phone',async ({page}) => {
  await demo(page,'Gym owner');
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('navigation',{name:'Mobile navigation'}).getByRole('link',{name:'Members',exact:true}).click();
  await page.getByLabel('Search members').fill('Maya Chen');
  await page.getByRole('link',{name:'Maya Chen',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Maya Chen',exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Fees and payments'})).toBeVisible();
  await expect(page.getByText('Total paid',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Receipt',exact:true}).first()).toBeVisible();
  await expect(page.getByRole('heading',{name:'Attendance history',exact:true})).toBeVisible();
  await page.getByLabel('Attendance period').selectOption('0');
  await expect(page.locator('.attendance-card').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  mkdirSync('.cache/verification',{recursive:true});
  await page.screenshot({path:'.cache/verification/member-profile-phone.png',fullPage:true,animations:'disabled'});
  await page.getByRole('link',{name:'Back to members'}).click();
  await expect(page.getByRole('heading',{name:'Member directory'})).toBeVisible();
});
