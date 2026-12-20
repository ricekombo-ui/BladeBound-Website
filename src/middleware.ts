import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { safeNext } from "@/lib/safe-next";

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;

  // Protect all /amc routes except login and the token-authenticated daily check-in link
  const isPublicAmcPath = pathname === "/amc/login" || pathname.startsWith("/amc/daily/");
  if (pathname.startsWith("/amc") && !isPublicAmcPath) {
    if (!user) {
      const loginUrl = request.nextUrl.clone();
      loginUrl.pathname = "/amc/login";
      return NextResponse.redirect(loginUrl);
    }
    const { data: profile, error } = await supabase.from("profiles").select("id").eq("user_id", user.id).maybeSingle();
    if (error || !profile) {
      return new NextResponse("This account does not have access to AMC.", { status: 403 });
    }
  }

  // Redirect logged-in users away from login page
  if (pathname === "/amc/login" && user) {
    const dashUrl = request.nextUrl.clone();
    dashUrl.pathname = safeNext(request.nextUrl.searchParams.get("next"));
    dashUrl.search = "";
    return NextResponse.redirect(dashUrl);
  }

  return supabaseResponse;
}

export const config = {
  matcher: ["/amc/:path*"],
};
