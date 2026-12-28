export class FeeRules {
  total(amount: number) { return amount; }
}

export interface Invoice { amount: number; status: string }

export enum Status { Paid = 'paid', Open = 'open' }
