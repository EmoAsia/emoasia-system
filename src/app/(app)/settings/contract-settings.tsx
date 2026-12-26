"use client";

import { saveContractSettings } from "@/app/actions/hr-contracts";
import { InlineActionForm } from "@/components/action-dialog";
import { Field } from "@/components/form-field";
import { InfoTip } from "@/components/info-tip";
import { NumField } from "@/components/num-cell";
import { Input } from "@/components/ui/input";
import { DEFAULT_NOTICE, type ContractSettings } from "@/lib/hr/contract";

const Head = ({ children, info }: { children: string; info: React.ReactNode }) => <h4 className="col-span-full mt-2 flex items-center border-b pb-1 text-sm font-semibold first:mt-0">{children}<InfoTip>{info}</InfoTip></h4>;

/** Phần của công ty trong hợp đồng nhân viên; số ngày thử việc, phép, thứ 7, ngày trả lương lấy từ quy định ở trên */
export function ContractSettingsForm({ s, company }: { s: ContractSettings; company: { name?: string; address?: string; phone?: string } }) {
  return (
    <InlineActionForm action={saveContractSettings} submitLabel="Lưu thông số hợp đồng" className="max-w-3xl sm:grid-cols-2">
      {(e) => {
        const text = (name: keyof ContractSettings, label: string, o: { info?: string; placeholder?: string; wide?: boolean } = {}) => (
          <Field label={label} htmlFor={`cs-${name}`} error={e[name]} info={o.info} className={o.wide ? "col-span-full" : undefined}><Input id={`cs-${name}`} name={name} defaultValue={s[name]} placeholder={o.placeholder} /></Field>
        );
        const time = (name: "workFrom" | "workTo" | "lunchFrom" | "lunchTo", label: string) => <Field label={label} htmlFor={`cs-${name}`} error={e[name]}><Input id={`cs-${name}`} name={name} type="time" defaultValue={s[name]} /></Field>;
        const int = (name: "leaveNotice" | "secrecyMonths" | "probationNotice" | "expiryNotice", label: string, info?: string) => <Field label={label} htmlFor={`cs-${name}`} error={e[name]} info={info}><NumField id={`cs-${name}`} name={name} kind="INT" defaultValue={s[name] ?? (name === "probationNotice" || name === "expiryNotice" ? DEFAULT_NOTICE[name] : undefined)} /></Field>;
        return (
          <>
            <Head info="Tên, địa chỉ, điện thoại để trống thì lấy ở tab Công ty & invoice">Công ty</Head>
            {text("legalName", "Tên công ty trên giấy phép", { placeholder: company.name })}
            {text("companyTaxCode", "Mã số doanh nghiệp")}
            {text("legalAddress", "Địa chỉ trụ sở", { placeholder: company.address, wide: true })}
            {text("legalPhone", "Điện thoại", { placeholder: company.phone })}
            {text("signPlace", "Nơi ký", { info: "Đầu dòng ngày tháng của hợp đồng, vd. Hà Nội" })}
            {text("rep", "Người đại diện ký")}
            {text("repTitle", "Chức vụ")}
            {text("proxy", "Giấy uỷ quyền", { info: "Khi người ký không phải đại diện pháp luật: số và ngày giấy uỷ quyền", wide: true })}
            <Head info="Ghi vào hợp đồng, chưa dùng để chấm công">Nơi và giờ làm việc</Head>
            {text("workPlace", "Địa điểm làm việc", { info: "Để trống thì lấy địa chỉ trụ sở", wide: true })}
            {time("workFrom", "Giờ vào làm")}
            {time("workTo", "Giờ tan làm")}
            {time("lunchFrom", "Nghỉ trưa từ")}
            {time("lunchTo", "Nghỉ trưa đến")}
            <Head info="Số trong điều khoản của mẫu nạp sẵn">Điều khoản</Head>
            {int("leaveNotice", "Báo trước khi nghỉ (ngày làm việc)")}
            {int("secrecyMonths", "Bảo mật sau nghỉ việc (tháng)")}
            <Head info="Báo ở chuông của Quản lý, mỗi việc một lần. Danh sách Nhân viên cũng tô màu từ lúc này.">Nhắc</Head>
            {int("probationNotice", "Trước khi hết thử việc (ngày)")}
            {int("expiryNotice", "Trước khi hết hạn hợp đồng (ngày)")}
          </>
        );
      }}
    </InlineActionForm>
  );
}
