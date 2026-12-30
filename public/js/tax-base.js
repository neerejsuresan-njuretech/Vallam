// The income tax steps that Vallam starts with. Amounts are in paise, rates in hundredths of a percent.
export const L = 10000000; // one lakh rupees
export const REGIMES = { new: 'New regime', old: 'Old regime' };
const NEW = { slabs: [[4 * L, 0], [8 * L, 500], [12 * L, 1000], [16 * L, 1500], [20 * L, 2000], [24 * L, 2500], [null, 3000]], standard: 7500000, rebate_upto: 12 * L, rebate: 6000000 };
const OLD = { slabs: [[2.5 * L, 0], [5 * L, 500], [10 * L, 2000], [null, 3000]], standard: 5000000, rebate_upto: 5 * L, rebate: 1250000 };
export const BASE = { cess: 400, new: NEW, old: OLD };
