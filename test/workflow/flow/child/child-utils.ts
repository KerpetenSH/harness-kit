import { flow } from "../../../../src/index.ts";
import type { ChildFlowDef, ChildFlowInput, ChildFlowResult } from "../../types/flow.ts";
import { QuoteStep } from "../QuoteStep.ts";
import { TaxStep } from "../TaxStep.ts";

export function childFlow(): ChildFlowDef {
  return flow<ChildFlowInput, ChildFlowResult>()
    .step(QuoteStep, { input: (state) => ({ amount: state.baseAmount }) })
    .derive("subtotal", (state) => ({ subtotal: state.quoted }))
    .step(TaxStep)
    .finish((state) => ({ childTotal: state.subtotal + state.tax }));
}
