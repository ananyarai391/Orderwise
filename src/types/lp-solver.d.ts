declare module 'javascript-lp-solver' {
  const solver: { Solve: (model: unknown) => { feasible: boolean; result: number; [variable: string]: number | boolean } };
  export default solver;
}
