// What the model has been told of the inbox and the plan, and the system-prompt sections and hidden message that bring it up to date.

import type { KataCore, PromptSections } from "../core/core-api";
import type { PlanOutline } from "../core/plan-outline";
import { INBOX_SECTION_CLEARED, PROMPT_TAGS, tagged } from "../core/wording";
import { holdsPlan, planTelling, PROMPT_MESSAGE, type SavedPlan, type Telling } from "./plan-told";

// `apart`: requests delivered to the model as separate messages still stand, as far as it knows.
type Details = { inbox: string; plan?: SavedPlan; apart?: boolean; at?: string };

// The first line of a request the live inbox delivers as a message of its own (`deliveryText` in core/inbox.ts).
const DELIVERED = /^Message from [^\n]*, sent to you through kata:/;
function delivery(entry: any): boolean {
	const content = entry.type === "custom_message" ? entry.content : entry.type === "message" && entry.message?.role === "user" ? entry.message.content : undefined;
	return DELIVERED.test(typeof content === "string" ? content : Array.isArray(content) ? content.map((part: any) => part?.text ?? "").join("") : "");
}

// The hidden message that brings the model's plan up to date: the whole plan, or what changed.
export const planMessage = ({ text, whole }: Pick<Telling, "text" | "whole">) => tagged("todo", whole ? `Current plan; it replaces earlier plan messages.\n${text}` : text);

export function promptReplay(tools: Pick<KataCore["tools"], "delivered">, append: (type: string, data: unknown) => void) {
	// The inbox a delegate's tool result last showed, and where the branch stood then.
	const toolShown = new Map<string | undefined, { inbox: string; at: number }>();
	const branchOf = (ctx: any) => ctx.sessionManager?.getBranch?.() ?? [];

	// Only committed messages count: omp can retry or discard a hook result. Compaction and /clear can change context, so
	// replay after crossing either boundary. /tree changes the branch inspected here. A tool result may have shown the inbox after the last snapshot.
	function told(ctx: any): { previous: Details; crossed: boolean } {
		let previous: Details = { inbox: "" }, crossed = false, at = -1, delivered = false;
		const branch = branchOf(ctx);
		for (let i = branch.length - 1; i >= 0; i--) {
			const entry = branch[i];
			if (entry.type === "compaction" || entry.type === "reset_boundary") { crossed = true; continue; }
			delivered ||= delivery(entry);
			// The details ride on the message the model got; with none to send, on an entry of their own.
			const details = entry.type === "custom_message" ? entry.details : entry.type === "custom" ? entry.data : undefined;
			if (entry.customType === PROMPT_MESSAGE && typeof details?.inbox === "string") {
				previous = details; at = i; break;
			}
		}
		// A request delivered since the last snapshot stands, whether or not a prompt has said so: its withdrawal is still to be told.
		if (delivered) previous = { ...previous, apart: true };
		const shown = toolShown.get(ctx.agent?.id);
		if (shown && !crossed && shown.at > at) previous = { ...previous, inbox: shown.inbox };
		return { previous, crossed };
	}

	return {
		/** A delegate's tool result showed `inbox` (what the core delivered), so the next prompt need not announce it again. */
		shown(ctx: any, inbox: string | undefined) {
			toolShown.set(ctx.agent?.id, { inbox: inbox ?? "", at: ctx.sessionManager?.getBranch?.()?.length ?? 0 });
		},
		/** What a lead's todo result (`toolCallId`) tells of `plan`, recorded beside it so the next prompt need not tell it again; undefined when the model holds it. */
		planResult(ctx: any, plan: PlanOutline, toolCallId: string | undefined): string | undefined {
			const telling = toolCallId ? planTelling(branchOf(ctx), plan) : undefined;
			if (telling) append(PROMPT_MESSAGE, { toolCallId, plan: telling.saved });
			return telling?.text;
		},
		holdsPlan: (ctx: any): boolean => holdsPlan(branchOf(ctx)),
		forget(ctx: any) { toolShown.delete(ctx.agent?.id); },
		/** The prompt update for a turn: new system-prompt sections and the hidden message, or nothing when the model already holds them. */
		build(event: any, ctx: any, sections: PromptSections, useTodo: boolean) {
			const ours = new RegExp(`^<(${Object.values(PROMPT_TAGS).join("|")})>`);
			const base = (Array.isArray(event.systemPrompt) ? event.systemPrompt : [event.systemPrompt || ""]).filter((s: string) => !ours.test(s));
			const out: string[] = [];
			// Something else (an earlier injection, another installer) may already carry the contract.
			// The stub of a failed fetch also yields to a contract already in the prompt: two contract sections confuse more than a missing stub.
			const stub = sections.contractStub && base.some((s: string) => s.includes(`<${PROMPT_TAGS.contract}>`));
			if (sections.contract && !stub && !base.some((s: string) => s.includes(sections.contract!.trim()))) out.push(tagged("contract", sections.contract));
			if (sections.assignment) out.push(tagged("assignment", sections.assignment));
			if (useTodo && sections.todoRules) out.push(tagged("todo", sections.todoRules));

			const { previous, crossed } = told(ctx);
			// Switched off for now, what the model still holds stays on record, so that switching on again can withdraw it.
			if (sections.inboxAt === "" && !crossed) sections = { ...sections, inbox: undefined, inboxAt: undefined, inboxTold: undefined };
			const inbox = sections.inbox ?? previous.inbox, at = sections.inboxAt ?? previous.at;
			// Switched off, or another address's: what the model holds of the earlier inbox is neither withdrawn nor replaced.
			const moved = sections.inboxAt !== undefined && (sections.inboxAt === "" || (previous.at !== undefined && previous.at !== sections.inboxAt));
			// A plan the core has not read yet (a rebind still running, Kata unreachable) leaves what was told as it is; only a known empty plan, or another todo backend, announces a clear.
			const plan = !useTodo || sections.plan === "" ? "" : sections.outline;
			const telling = plan === undefined ? undefined : planTelling(branchOf(ctx), plan);
			const updates: string[] = [];
			const send = (current: string, last: string) => current !== last || (crossed && !!current);
			// Requests the live inbox delivered to the model as separate messages are not in the section, and they still stand. Once the last
			// one clears, the model is told so, though the section itself may not have changed.
			const stands = !!sections.inboxTold, known = sections.inbox !== undefined;
			const withdrawn = !!previous.apart && known && !stands && !moved;
			const inboxDue = withdrawn || send(inbox, previous.inbox);
			if (inboxDue && (inbox || !moved)) updates.push(inbox
				? tagged("inbox", `Current Kata inbox${moved ? "" : ` (replaces earlier inbox section messages${stands ? "; requests delivered to you as separate messages still stand" : withdrawn ? "; no request delivered to you as a separate message stands beyond those listed here" : ""})`}:\n${inbox}`)
				: stands ? INBOX_SECTION_CLEARED
				: `The Kata inbox is now empty; earlier inbox messages no longer apply.${withdrawn ? " No request delivered to you as a separate message stands either." : ""}`);
			if (telling) updates.push(telling.saved ? planMessage(telling) : telling.text);
			// The message carries the inbox (or its clear) to the model, so a tool result does not announce it again.
			if (sections.inbox !== undefined && send(inbox, previous.inbox)) tools.delivered(ctx, inbox);
			// What stood apart at another address says nothing of this one.
			const apart = moved || (inboxDue && (stands || known)) ? stands : !!previous.apart;
			const details: Details = { inbox, ...(telling ? { plan: telling.saved } : {}), ...(apart ? { apart } : {}), ...(at !== undefined ? { at } : {}) };
			const message = updates.length ? { customType: PROMPT_MESSAGE, content: updates.join("\n\n"), display: false, attribution: "agent", details } : undefined;
			// The address what the model holds is of is recorded even with nothing to tell it.
			if (!message && at !== previous.at && (at || previous.at || previous.inbox)) append(PROMPT_MESSAGE, details);
			if (!out.length && !message) return;
			return { ...(out.length ? { systemPrompt: [...base, out.join("\n\n")] } : {}), ...(message ? { message } : {}) };
		},
	};
}
