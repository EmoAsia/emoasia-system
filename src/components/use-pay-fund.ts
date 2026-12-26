"use client";

import { useEffect, useState } from "react";
import type { FundOption } from "./fund-select";

const KEY = "pay:last-fund";

/** Quỹ chi tiền (trả NCC, đã chi đề nghị): điền sẵn quỹ vừa dùng trên máy này, thường chi cả đợt từ một tài khoản */
export function usePayFund(funds: FundOption[] | undefined): [string, (id: string) => void] {
  const [id, setId] = useState("");
  useEffect(() => {
    const last = localStorage.getItem(KEY);
    if (last && funds?.some((f) => f.id === last)) setId(last);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return [id, (v) => { setId(v); localStorage.setItem(KEY, v); }];
}
