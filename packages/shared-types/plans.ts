import type {PublicGymPlan} from './index';

export function planTerm(plan: PublicGymPlan) {
  return plan.term ?? (plan.duration_days + (plan.duration_days === 1 ? ' day' : ' days'));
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
