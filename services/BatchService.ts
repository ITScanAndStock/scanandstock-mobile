import { Batch, BoxedProduct, ScannedProduct } from "@/model/Batch";
import { Method, StockModel } from "@/model/Stock";
import apiClient from "./ApiService";

type DecodedCode = { gtin: string };
type ScanResult = ScannedProduct & { unit?: unknown };

const isSoldByTheBox = (result: ScanResult): result is BoxedProduct =>
  typeof result.unit === "number" && Number.isInteger(result.unit) && result.unit > 0;

class BatchService {
  async findScannedProduct(code: string): Promise<ScannedProduct | null> {
    const [first] = await this.scanResults(code);
    return first ? { stockId: first.stockId, designation: first.designation } : null;
  }

  async findUnitChoice(code: string): Promise<BoxedProduct | null> {
    const [first] = await this.scanResults(code);
    return first && isSoldByTheBox(first)
      ? { stockId: first.stockId, designation: first.designation, unit: first.unit }
      : null;
  }

  async getBatches(stockId: number): Promise<Batch[]> {
    const response = await apiClient.get<Batch[] | "">("/product/batches", { params: { stockId } });
    return response.data || [];
  }

  async withdrawFromBatch(stockId: number, stockDetailsId: number): Promise<{ message: string }> {
    const response = await apiClient.put<{ message: string }>("/product/stock", {
      stockId,
      stockDetailsId,
      action: Method.decrease,
      // Without it, the API takes a whole box off a product managed by the box.
      updateUnit: true,
      force: true,
    } satisfies Partial<StockModel>);
    return response.data;
  }

  private async scanResults(code: string): Promise<ScanResult[]> {
    const decoded = await apiClient.get<DecodedCode>("/product/decode", { params: { code } });
    const scanned = await apiClient.get<ScanResult[] | "">("/product/scan", {
      params: { code: decoded.data.gtin },
    });
    return scanned.data || [];
  }
}

export default new BatchService();
