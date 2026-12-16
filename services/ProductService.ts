import { AxiosErrorType } from "../model/ApiError";
import { StatsModel, StatsResponse } from "../model/Stats";
import { Method, StockModel, UnitChoice } from "../model/Stock";
import HeaderStore from "../state/HeaderStore";
import { sentUnder } from "./AccountResponse";
import apiClient from "./ApiService";
import { movementErrorToast } from "./MovementErrorToast";
import ToastService from "./ToastService";

export const MOVEMENT_PAGE_SIZE = 20;

const UNITS_LABEL = "Nombre d'unités";

function successMessage(message: string): string {
  const [first, ...others] = message.split("<br/>");
  const units = others.map((line) => line.trim()).find((line) => line.startsWith(UNITS_LABEL));
  return units ? `${first}\n${units}` : first;
}

class ProductService {
  async getMovementsPage(accountId: string, offset: number): Promise<StatsModel[]> {
    const response = await apiClient.get<StatsResponse>("/statistics/stocks", {
      params: { "page.size": MOVEMENT_PAGE_SIZE, "page.offset": offset },
    });
    return sentUnder(accountId, response)?.content ?? [];
  }

  async scan(
    code: string,
    method: Method,
    force?: boolean,
    choice?: UnitChoice,
    stockId?: number,
  ): Promise<StockModel> {
    try {
      const stockModel = this.getStockModel(code, method, force, choice, stockId);
      const response = await apiClient.put<any>("/product/stock", stockModel);

      ToastService.success(successMessage(response.data.message), "Succès");

      return response.data;
    } catch (error) {
      const axiosError = error as AxiosErrorType;

      if (__DEV__) {
        console.error("code scanné", code);
        console.error("❌ Erreur lors du scan");
        console.error("Status:", axiosError.response?.status);
        console.error("Message:", axiosError.response?.data);
        console.error("URL:", axiosError.config?.url);
      }
      const toast = movementErrorToast({
        response: axiosError.response,
        badgeSent: !!axiosError.config?.headers?.["Badge-Id"],
        tracingEnabled: HeaderStore.isTracingEnabled(),
      });
      if (toast) {
        ToastService.error(...toast);
      }
      throw error;
    }
  }
  getStockModel(scan: string, method: Method, force?: boolean, choice?: UnitChoice, stockId = 0): StockModel {
    const stockModel = new StockModel();
    stockModel.code = scan;
    stockModel.stockId = stockId;
    stockModel.action = method;
    if (force) {
      stockModel.force = true;
    }
    stockModel.updateUnit = method === Method.increase && choice === "unit";
    return stockModel;
  }
}

// Exporter une instance de la classe
export default new ProductService();
