import type { MiddlewareHandler } from "hono";
import { bad } from "./http-error.js";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** 本机服务只接受本机地址；浏览器写入必须来自同一源。无 Origin 的 JSON CLI 仍可用。 */
export const localRequestGuard: MiddlewareHandler = async (c, next) => {
  const target = new URL(c.req.url);
  if (!LOCAL_HOSTS.has(target.hostname)) throw bad(403, "HOST_FORBIDDEN", "请通过本机地址访问服务。");
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    const origin = c.req.header("origin");
    const site = c.req.header("sec-fetch-site");
    if ((origin !== undefined && origin !== target.origin) || site === "cross-site" || site === "same-site") {
      throw bad(403, "ORIGIN_FORBIDDEN", "该页面不能修改本机数据，请回到本项目页面操作。");
    }
    if (["POST", "PUT", "PATCH"].includes(c.req.method) && c.req.header("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      throw bad(415, "CONTENT_TYPE_INVALID", "请使用 application/json 提交请求。");
    }
  }
  await next();
};
