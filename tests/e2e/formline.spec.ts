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

async function login(page:Page,username:string,password:string,workspace?:string) {
  await page.goto('/?signin=1',{waitUntil:'commit'});
  await page.getByLabel('Username or email').fill(username);
  await page.getByLabel('Password',{exact:true}).fill(password);
  if (workspace) {
    await page.getByRole('button',{name:'Use workspace code'}).click();
    await page.getByLabel('Workspace code',{exact:true}).fill(workspace);
  }
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
}

async function changeTemporary(page:Page) {
  const gate = page.getByRole('dialog',{name:'Change temporary password'});
  await gate.getByLabel('Temporary password').fill(temp);
  await gate.getByLabel('New password').fill(permanent);
  await gate.getByRole('button',{name:'Change password',exact:true}).click();
  await expect(gate).toBeHidden();
}

test('gym provisioning and complete role-based operating flow',async ({browser,baseURL}) => {
  const workspace = 'gym-'+Date.now();
  const admin = await browser.newPage({baseURL});
  await demo(admin,'Super admin');
  await admin.getByRole('button',{name:'Create gym',exact:true}).click();
  const provision = admin.getByRole('dialog',{name:'Create gym workspace'});
  await provision.getByLabel('Gym name').fill('Verification '+workspace);
  await provision.getByLabel('Workspace code').fill(workspace);
  await provision.getByLabel('Owner full name').fill('New Owner');
  await provision.getByLabel('Owner username').fill('verify-owner');
  await provision.getByLabel('Owner temporary password').fill(temp);
  await provision.getByLabel('Subscription plan').selectOption({label:'Professional'});
  await provision.getByRole('button',{name:'Create gym',exact:true}).click();
  await expect(provision).toBeHidden();
  await admin.getByRole('row').filter({hasText:workspace}).getByRole('button',{name:'Manage'}).click();
  const gymSettings = admin.getByRole('dialog',{name:'Verification '+workspace});
  await expect(gymSettings.getByRole('checkbox',{name:'Progress',exact:true})).toBeChecked();
  await gymSettings.getByRole('checkbox',{name:'Progress',exact:true}).click();
  await expect(gymSettings.getByRole('checkbox',{name:'Progress',exact:true})).not.toBeChecked();
  await gymSettings.getByRole('checkbox',{name:'Progress',exact:true}).click();
  await expect(gymSettings.getByRole('checkbox',{name:'Progress',exact:true})).toBeChecked();

  const owner = await browser.newPage({baseURL});
  await login(owner,'verify-owner',temp,workspace);
  await changeTemporary(owner);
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
  await dialog.getByLabel('Member login username').fill('verify-member');
  await dialog.getByLabel('Temporary password').fill(temp);
  await dialog.getByLabel('Member consents to staff viewing progress').check();
  await dialog.getByRole('button',{name:'Save changes'}).click();
  await expect(dialog).toBeHidden();
  await expect(owner.getByRole('row').filter({hasText:'Verification Member'})).toBeVisible();
  await owner.getByRole('link',{name:'Memberships',exact:true}).click();
  await owner.getByRole('button',{name:'Assign membership'}).click();
  dialog = owner.getByRole('dialog');
  await dialog.getByLabel('Member',{exact:true}).selectOption({label:'Verification Member'});
  await dialog.getByLabel('Membership plan').selectOption({label:'Verification 30-day plan'});
  await dialog.getByRole('button',{name:'Save changes'}).click();
  await expect(dialog).toBeHidden();

  const member = await browser.newPage({baseURL});
  await login(member,'verify-member',temp,workspace);
  await changeTemporary(member);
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
  await dialog.getByRole('button',{name:'Save changes'}).click();
  await expect(dialog).toBeHidden();
  await expect(owner.getByText('₹1,224.25',{exact:true})).toBeVisible();

  const toggle = gymSettings.getByRole('checkbox',{name:'Progress',exact:true});
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(member.getByRole('link',{name:'Progress',exact:true})).toHaveCount(0,{timeout:15000});
  await expect(member.getByText('This module is unavailable')).toBeVisible();
  const response = await member.request.post(api+'/auth/login',{
    headers:{'X-Formline-Client':'native'},data:{username:'verify-member',password:permanent,tenant:workspace},
  });
  expect(response.ok()).toBeTruthy();
  const token = (await response.json()).access_token;
  const blocked = await member.request.get(api+'/progress',{headers:{Authorization:'Bearer '+token}});
  expect(blocked.status()).toBe(403);
  await Promise.all([admin.close(),owner.close(),member.close()]);
});

test('desktop, tablet, and phone layouts',async ({page}) => {
  mkdirSync('.cache/verification',{recursive:true});
  await page.setViewportSize({width:1440,height:1000});
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'About the gym'})).toBeVisible();
  await expect(page.getByLabel('Username or email')).toHaveCount(0);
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


test('phone sign-in stays within the viewport and supports thumb navigation',async ({page}) => {
  await page.setViewportSize({width:320,height:740});
  await page.goto('/?signin=1');
  const username = page.getByLabel('Username or email');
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
  await dock.getByRole('button',{name:'More'}).click();
  await expect(page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Settings'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dock.getByRole('button',{name:'More'})).toHaveAttribute('aria-expanded','false');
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
