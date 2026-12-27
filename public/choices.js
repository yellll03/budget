// The options in the dropdowns, and the fields built from them.

export const OTHER = 'Other';
export const INCOME_SOURCES = ['Salary', 'Allowance', 'Freelance Work', 'Business Income', 'Commission', 'Remittance', 'Scholarship or Stipend', 'Pension'];
export const BILL_GROUPS = [
  ['Household', ['Rent', 'Electricity', 'Water', 'Internet', 'Mobile Plan or Load', 'Meal Plan']],
  ['Financial', ['Loan Payment', 'Credit Card', 'Insurance', 'Family Support', 'Tuition Fee']],
  ['Subscriptions', ['Netflix', 'Spotify', 'YouTube Premium', 'Cloud Storage', 'Gym Membership']],
];
const SUBSCRIPTIONS = new Set(BILL_GROUPS[2][1]);
export const billKind = (name) => (SUBSCRIPTIONS.has(name) ? 'subscription' : 'bill');
export const GOAL_TYPES = ['Emergency Fund', 'Health and Medical', 'Travel', 'Education', 'Gadget', 'Home', 'Vehicle', 'Special Occasion', 'Retirement'];

const pairs = (list) => [...list, OTHER].map((name) => [name, name]);
/** Splits a saved name back into "picked from the list" and "typed by the person". */
const split = (name, list) => (!name ? {} : list.includes(name) ? { picked: name } : { picked: OTHER, custom: name });

/** A dropdown, plus a box to type a name when Other is chosen. */
export const pick = (label, customLabel, list) => [
  { name: 'picked', label, kind: 'select', required: true, placeholder: `Select ${/^[aeiou]/i.test(label) ? 'an' : 'a'} ${label.toLowerCase()}`, options: pairs(list) },
  { name: 'custom', label: customLabel, required: true, max: 60, show: (v) => v.picked === OTHER },
];
export const picked = (name, list) => split(name, list);
export const nameOf = ({ picked: choice, custom, ...rest }) => ({ ...rest, name: choice === OTHER ? custom : choice });

/** Goals always have an optional name, so "Travel" can become "Siargao with friends". */
export const goalFields = [
  { name: 'picked', label: 'Goal Type', kind: 'select', required: true, placeholder: 'Select a goal type', options: pairs(GOAL_TYPES) },
  { name: 'custom', label: 'Goal Name', max: 60, hint: 'Give it your own name, such as “Siargao Trip”.', show: (v) => v.picked !== OTHER },
  { name: 'custom_required', label: 'Goal Name', max: 60, required: true, show: (v) => v.picked === OTHER },
];
export const goalName = ({ picked: choice, custom, custom_required: typed, ...rest }) => ({ ...rest, name: (choice === OTHER ? typed : custom?.trim() || choice) });
