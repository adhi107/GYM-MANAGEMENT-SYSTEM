import rates from './fitness_zone_rates.json';
import type {PublicGymCatalogue} from './index';
import {business} from './branding';

export const fitnessZoneFlyer: PublicGymCatalogue = {
  name: business.name,
  accent: rates.accent,
  currency: 'INR',
  branches: [{id:'main',name:'Attili'}],
  plans: rates.offerings.flatMap(offering => rates.terms.map(({months,days}, index) => {
    const term = months + (months === 1 ? ' month' : ' months');
    return {
      id: offering.key + '-' + months + 'm', name: offering.name + ' · ' + term,
      collection: offering.name, term, description: offering.description,
      duration_days: days, duration_months:months, price_minor: offering.prices[index] * 100, joining_fee_minor: 0,
    };
  })),
  trial_booking: false,
  checkout_available: true,
};
