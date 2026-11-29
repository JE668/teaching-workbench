import { NextRequest, NextResponse } from "next/server";

/**
 * Vercel Edge Middleware — HTTP Basic Auth 保护。
 * 只拦截页面请求，API 路径 (/api/*) 跳过认证，
 * 否则前端 fetch() 无法自动携带 Basic Auth 凭据，
 * 导致所有 API 返回 401 + HTML。
 */
export function middleware(request: NextRequest) {
  // API 路径跳过认证，由 Flask 后端自行处理
  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.next();
  }

  const authHeader = request.headers.get("authorization");

  if (!authHeader || !authHeader.startsWith("Basic ")) {
    return new NextResponse(null, {
      status: 401,
      headers: {
        "WWW-Authenticate": 'Basic realm="中考模拟系统", charset="UTF-8"',
      },
    });
  }

  const base64Credentials = authHeader.split(" ")[1];
  const credentials = atob(base64Credentials);
  const [username, password] = credentials.split(":");

  const validUser = process.env.AUTH_USER || "admin";
  const validPass = process.env.AUTH_PASS || "zhongkao2025";

  if (username !== validUser || password !== validPass) {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
