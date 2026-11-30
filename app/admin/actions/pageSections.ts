"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { triggerDeploy } from "@/lib/cms/triggerDeploy";

export interface ActionResult {
  ok: boolean;
  error?: string;
}

export async function updatePageSection(
  sectionId: string,
  content: Record<string, unknown>,
  isVisible: boolean
): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase
    .from("page_sections")
    .update({ content, is_visible: isVisible } as never)
    .eq("id", sectionId);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/", "layout");
  after(triggerDeploy);
  return { ok: true };
}
