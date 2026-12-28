import type {PublicGymPlan} from './index';

export function planTerm(plan: Pick<PublicGymPlan,'term'|'duration_days'|'duration_months'>) {
  if (plan.term) return plan.term;
  if (plan.duration_months) return plan.duration_months + (plan.duration_months === 1 ? ' month' : ' months');
  return plan.duration_days + (plan.duration_days === 1 ? ' day' : ' days');
}

export function comparePlanPrice(plan:PublicGymPlan, options:PublicGymPlan[]) {
  const months = plan.duration_months ?? 0;
  const monthly = options.find(option => option.duration_months === 1);
  return {
    perMonthMinor: months > 1 ? Math.round(plan.price_minor/months) : null,
    savingsMinor: monthly && months > 1 ? Math.max(0,monthly.price_minor*months-plan.price_minor) : 0,
  };
}

export function groupPlans(plans: PublicGymPlan[]) {
  const groups = new Map<string, {key: string; title: string; options: PublicGymPlan[]}>();
  for (const plan of plans) {
    const key = plan.collection ? 'collection:' + plan.collection : plan.id;
    const group = groups.get(key) ?? {key, title: plan.collection ?? plan.name, options: []};
    group.options.push(plan);
    groups.set(key, group);
  }
  return Array.from(groups.values(), group => ({
    ...group, options: group.options.sort((first, second) => first.duration_days - second.duration_days),
  })).sort((first, second) => first.options[0].price_minor - second.options[0].price_minor);
}
