/** Price previews are separate from the spend grant and never submit a generation. */
export type GenerationCostRequest = {
  vendor: "tapnow" | "runninghub" | "oiioii" | "updream";
  request: unknown;
  variants: number;
  sendInputs?: boolean;
};

export type GenerationCost =
  | {
      state: "price";
      amount: number;
      unit: string;
      variants: number;
      insufficient?: boolean;
      listPriceOnly?: boolean;
      upperBound?: boolean;
      free?: boolean;
      ticket?: string;
    }
  | { state: "inputs"; images: number }
  | { state: "unavailable"; message?: string };
