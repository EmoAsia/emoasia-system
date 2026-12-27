"use client";

import { saveAiModels } from "@/app/actions/settings";
import { InlineActionForm } from "@/components/action-dialog";
import { Field, NativeSelect } from "@/components/form-field";
import { AI_MODELS, AI_TASKS, AI_TASK_LABEL, aiModelFor, type AiModels } from "@/lib/domain/ai-models";

/** Model Claude cho từng tác vụ AI — chỉ Quản trị; mặc định Haiku */
export function AiModelsForm({ models }: { models?: AiModels }) {
  return (
    <InlineActionForm action={saveAiModels} submitLabel="Lưu model" successMessage="Đã lưu model AI" className="max-w-xl">
      {() => (
        <>
          {AI_TASKS.map((t) => (
            <Field key={t} label={AI_TASK_LABEL[t]} htmlFor={`ai-model-${t}`}>
              <NativeSelect id={`ai-model-${t}`} name={t} defaultValue={aiModelFor({ aiModels: models }, t)}>
                {AI_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </NativeSelect>
            </Field>
          ))}
        </>
      )}
    </InlineActionForm>
  );
}
