import { make, Status, type Invoice } from './factory';

export function bill(i: Invoice) {
  return make().total(i.amount);
}

export function isPaid(i: Invoice) {
  return i.status === Status.Paid;
}
