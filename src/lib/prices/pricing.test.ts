import { describe, expect, it } from "vitest";
import { average, percentChange, productSize, purchaseFor, unitPrice } from "./pricing";

const product = (name: string, quantity: number | null = null, unit: "g" | "kg" | "ml" | "l" | null = null, pack = 1) => ({ name, quantity, unit, pack });

describe("productSize", () => {
  it("usa la cantidad del catálogo multiplicada por el pack", () => {
    expect(productSize(product("Arroz Extra COSTEÑO Bolsa 5Kg", 5, "kg"))).toEqual({ kind: "pack", amount: { dim: "mass", value: 5000 } });
    expect(productSize(product("Leche GLORIA Pack 6 latas 400g", 400, "g", 6))).toEqual({ kind: "pack", amount: { dim: "mass", value: 2400 } });
  });

  it("reconoce lo que se vende por kilo", () => {
    expect(productSize(product("Cebolla Roja x kg"))).toEqual({ kind: "weight" });
    expect(productSize(product("Tomate Italiano"), { perKg: true })).toEqual({ kind: "weight" });
  });

  it("reconoce unidades en el nombre", () => {
    expect(productSize(product("Suprema de Pollo AVINKA Bolsa 4un"))).toEqual({ kind: "pack", amount: { dim: "count", value: 4 } });
    expect(productSize(product("Lechuga Crespa VIVA x und."))).toEqual({ kind: "pack", amount: { dim: "count", value: 1 } });
    expect(productSize(product("Queso Paria LA MATILDE"))).toEqual({ kind: "unknown" });
  });
});

describe("purchaseFor", () => {
  it("redondea hacia arriba los paquetes", () => {
    const size = productSize(product("Arroz 750g", 750, "g"));
    expect(purchaseFor([{ dim: "mass", value: 800 }], size, 4.5)).toEqual({ packs: 2, kg: null, total: 9, exact: true });
    expect(purchaseFor([{ dim: "mass", value: 750 }], size, 4.5)).toMatchObject({ packs: 1, total: 4.5 });
  });

  it("por peso, cobra lo que se pide en pasos de 50 g", () => {
    expect(purchaseFor([{ dim: "mass", value: 730 }], { kind: "weight" }, 5.79)).toEqual({ packs: null, kg: 0.75, total: 4.34, exact: true });
  });

  it("por peso, respeta de a cuánto vende la tienda", () => {
    // Cebolla de a 0.35 kg: 450 g → 2 × 0.35 = 0.7 kg
    expect(purchaseFor([{ dim: "mass", value: 450 }], { kind: "weight", stepKg: 0.35 }, 5.79)).toEqual({ packs: null, kg: 0.7, total: 4.05, exact: true });
    // 15 g de ají → la mínima de 0.1 kg
    expect(purchaseFor([{ dim: "mass", value: 15 }], { kind: "weight", stepKg: 0.1 }, 9.3)).toMatchObject({ kg: 0.1, total: 0.93 });
    expect(productSize(product("Cebolla Roja x kg"), { perKg: true, kgStep: 0.35 })).toEqual({ kind: "weight", stepKg: 0.35 });
  });

  it("pasa unidades a gramos con el peso por unidad", () => {
    // 3 cebollas de 150 g = 450 g
    expect(purchaseFor([{ dim: "count", value: 3 }], { kind: "weight" }, 6, 150)).toMatchObject({ kg: 0.45, total: 2.7, exact: true });
    // 600 g de pechuga en bolsas de 4 unidades de 150 g → 1 bolsa
    expect(purchaseFor([{ dim: "mass", value: 600 }], { kind: "pack", amount: { dim: "count", value: 4 } }, 20, 150)).toMatchObject({ packs: 1, exact: true });
  });

  it("si no se puede comparar, cuenta un paquete", () => {
    expect(purchaseFor([{ dim: "count", value: 3 }], { kind: "pack", amount: { dim: "mass", value: 1000 } }, 8)).toEqual({ packs: 1, kg: null, total: 8, exact: false });
    expect(purchaseFor([], { kind: "unknown" }, 8)).toMatchObject({ packs: 1, exact: false });
  });
});

describe("unitPrice", () => {
  it("da el precio por kilo, litro o unidad", () => {
    expect(unitPrice({ kind: "pack", amount: { dim: "mass", value: 500 } }, 4)).toEqual({ per: "kg", value: 8 });
    expect(unitPrice({ kind: "pack", amount: { dim: "volume", value: 900 } }, 9)).toEqual({ per: "l", value: 10 });
    expect(unitPrice({ kind: "pack", amount: { dim: "count", value: 4 } }, 20)).toEqual({ per: "unit", value: 5 });
    expect(unitPrice({ kind: "weight" }, 5.79)).toEqual({ per: "kg", value: 5.79 });
    expect(unitPrice({ kind: "unknown" }, 5)).toBeNull();
  });
});

describe("promedios", () => {
  it("calcula promedio y variación", () => {
    expect(average([4, 5, 6.5])).toBe(5.17);
    expect(average([])).toBeNull();
    expect(percentChange(10, 11.5)).toBe(15);
    expect(percentChange(null, 3)).toBeNull();
  });
});
