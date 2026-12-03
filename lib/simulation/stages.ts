import type { Phase } from "../chain/referenda";

const deposit = 100;
export const VOTING_OFFSET = 350;
export const CONFIRMATION_OFFSET = 600;
export const UNBOND_OFFSET = CONFIRMATION_OFFSET + 1;
export const APPROVAL_OFFSET = 1_800;
export const ENACTMENT_OFFSET = 3_000;
export const PAYOUT_PERIOD = 57_600;
export const DECISION_PERIOD = 28_800;
export const DEPOSIT_TIMEOUT = 403_200;

type Stage = {
  id: string;
  label: string;
  descriptionRu: string;
  offset: number;
  phase: Phase;
  event?: string;
  group?: "Referendum" | "Payout" | "Dashboard";
};

export const STEPS = [
  { id: "submitted", label: "Awaiting decision deposit", offset: deposit, phase: "preparing", event: "Submitted",
    descriptionRu: "Заявка подана. Для перехода к голосованию нужно внести залог и пройти период подготовки." },
  { id: "voting", label: "Voting", offset: VOTING_OFFSET, phase: "deciding", event: "DecisionStarted",
    descriptionRu: "Идёт голосование. Для одобрения нужно достичь порогов одобрения и поддержки." },
  { id: "confirming", label: "Confirming", offset: CONFIRMATION_OFFSET, phase: "confirming", event: "ConfirmStarted",
    descriptionRu: "Оба порога достигнуты. Они должны удерживаться до конца периода подтверждения." },
  { id: "approved", label: "Approved · awaiting enactment", offset: APPROVAL_OFFSET, phase: "approved", event: "Confirmed",
    descriptionRu: "Референдум одобрен. Расход казны появится после исполнения решения." },
  { id: "unlocking", label: "Awaiting pool withdrawal", offset: ENACTMENT_OFFSET, phase: "approved", group: "Payout",
    descriptionRu: "Расход зарегистрирован. Свободных средств пока мало, часть средств разблокируется в стейкинг-пуле." },
  { id: "ready", label: "Ready for payout", offset: 5_010, phase: "approved", group: "Payout",
    descriptionRu: "На казне достаточно свободных средств, окно выплаты открыто." },
  { id: "failed", label: "Payout failed", offset: 5_100, phase: "approved", group: "Payout",
    descriptionRu: "Попытка выплаты завершилась ошибкой. Её можно повторить до закрытия окна выплаты." },
  { id: "paidRetry", label: "Paid after retry", offset: 5_200, phase: "approved", group: "Payout",
    descriptionRu: "Повторная попытка успешна. Средства перечислены получателю." },
  { id: "preparing", label: "Preparing · deposit placed", offset: 220, phase: "preparing", event: "DecisionDepositPlaced",
    descriptionRu: "Залог внесён. Заявка проходит обязательный период подготовки." },
  { id: "queueing", label: "Queued", offset: 345, phase: "queueing",
    descriptionRu: "Период подготовки завершён. Заявка ждёт свободного слота для голосования в своём треке." },
  { id: "confirmationLost", label: "Confirmation interrupted", offset: 750, phase: "deciding", event: "ConfirmAborted",
    descriptionRu: "Поддержка упала ниже порога. Заявка вернулась к голосованию." },
  { id: "rejected", label: "Rejected", offset: VOTING_OFFSET + DECISION_PERIOD, phase: "rejected", event: "Rejected",
    descriptionRu: "Голосование завершилось без достижения требуемых порогов. Расход не зарегистрирован." },
  { id: "timedOut", label: "Timed out", offset: deposit + DEPOSIT_TIMEOUT, phase: "timedOut", event: "TimedOut",
    descriptionRu: "Истёк срок, отведённый на переход к голосованию. В этом сценарии залог так и не был внесён." },
  { id: "cancelled", label: "Cancelled", offset: 1_000, phase: "cancelled", event: "Cancelled",
    descriptionRu: "Референдум отменён до принятия решения. Расход не зарегистрирован." },
  { id: "killed", label: "Killed", offset: 1_100, phase: "killed", event: "Killed",
    descriptionRu: "Референдум принудительно остановлен, депозиты списаны. Расход не зарегистрирован." },
  { id: "executionFailed", label: "Approved · enactment failed", offset: ENACTMENT_OFFSET, phase: "approved", group: "Payout",
    descriptionRu: "Референдум одобрен, но при исполнении решения сеть вернула ошибку." },
  { id: "nestedFailure", label: "Approved · nested call failed", offset: ENACTMENT_OFFSET, phase: "approved", group: "Payout",
    descriptionRu: "Внешний вызов исполнен, но вложенная операция с казной завершилась ошибкой." },
  { id: "delayed", label: "Awaiting payout window", offset: ENACTMENT_OFFSET, phase: "approved", group: "Payout",
    descriptionRu: "Расход зарегистрирован с будущей датой начала выплаты. До указанного блока запрос выплаты недоступен." },
  { id: "underfunded", label: "Insufficient liquid funds", offset: ENACTMENT_OFFSET, phase: "approved", group: "Payout",
    descriptionRu: "Окно выплаты открыто, но свободных средств не хватает. Запланированной разблокировки для покрытия дефицита нет." },
  { id: "expired", label: "Payout window expired", offset: ENACTMENT_OFFSET + PAYOUT_PERIOD, phase: "approved", group: "Payout",
    descriptionRu: "Срок выплаты истёк. Запросить выплату по этому расходу больше нельзя." },
  { id: "voided", label: "Spend voided", offset: 5_150, phase: "approved", group: "Payout",
    descriptionRu: "Расход аннулирован и удалён из списка открытых. В истории референдума есть запись об аннулировании." },
  { id: "unknown", label: "Payment state unavailable", offset: 5_080, phase: "approved", group: "Payout",
    descriptionRu: "Расход найден, но его состояние выплаты недоступно для чтения." },
  { id: "paid", label: "Paid on first attempt", offset: 5_050, phase: "approved", group: "Payout",
    descriptionRu: "Средства перечислены получателю с первой попытки." },
  { id: "unconfigured", label: "Empty / unconfigured treasury", offset: deposit, phase: "preparing", group: "Dashboard",
    descriptionRu: "Пустая витрина: нет настроек пула, мультисиг и инфраструктуры, индекс истории ещё не заполнен." },
  { id: "mixed", label: "Multiple approved spends", offset: 5_010, phase: "approved", group: "Dashboard",
    descriptionRu: "Несколько расходов одновременно: готовый к выплате, отложенный и просроченный." },
  { id: "withdrawable", label: "Pool funds ready to withdraw", offset: 5_000, phase: "approved", group: "Payout",
    descriptionRu: "Средства в пуле уже разблокированы. Для выплаты их ещё нужно вывести в казну." },
  { id: "missingSpend", label: "Current spend status unavailable", offset: 5_090, phase: "approved", group: "Payout",
    descriptionRu: "Одобрение расхода есть в истории, а текущая запись о расходе недоступна. Итог выплаты пока неизвестен." },
  { id: "feesOnly", label: "Fees only · no incoming transfers", offset: VOTING_OFFSET, phase: "deciding", group: "Dashboard",
    descriptionRu: "Индекс истории работает: комиссии есть, а обычных входящих переводов на казну пока нет." },
  { id: "poolUnavailable", label: "Staking pool data unavailable", offset: 5_010, phase: "approved", group: "Dashboard",
    descriptionRu: "Снимок казны получен, но данные стейкинг-пула временно недоступны." },
  { id: "unbondStarted", label: "Confirming · pool withdrawal started", offset: UNBOND_OFFSET, phase: "confirming",
    descriptionRu: "Мультисиг начал разблокировку средств во время подтверждения." },
  { id: "grant1000", label: "$1,000 grant · Medium Spender", offset: VOTING_OFFSET, phase: "deciding", group: "Dashboard",
    descriptionRu: "Демонстрация заявки на 2,500,000 VARA с параметрами Medium Spender из ревью." },
  { id: "mismatchedApplication", label: "Application amount mismatch", offset: VOTING_OFFSET, phase: "deciding", group: "Dashboard",
    descriptionRu: "Сумма в тексте заявки отличается от суммы в вызове. Интерфейс предупреждает об этом." },
  { id: "textVerified", label: "Text proposal · verified hash", offset: VOTING_OFFSET, phase: "deciding", group: "Dashboard",
    descriptionRu: "Текстовый референдум: хеш опубликованного текста совпадает с хешем в вызове." },
] as const satisfies readonly Stage[];

export type StageId = typeof STEPS[number]["id"];
export const stepIndex = (id: StageId) => STEPS.findIndex((step) => step.id === id);
export function stageAt(index: number): Stage {
  return STEPS[index] ?? STEPS[0];
}

const branches: Partial<Record<StageId, StageId[]>> = {
  submitted: ["voting", "preparing", "timedOut"],
  preparing: ["voting", "queueing"],
  queueing: ["voting"],
  voting: ["confirming", "rejected", "cancelled", "killed"],
  confirming: ["unbondStarted", "confirmationLost"],
  unbondStarted: ["approved"],
  confirmationLost: ["rejected", "cancelled", "killed"],
  approved: ["unlocking", "executionFailed"],
  unlocking: ["ready", "withdrawable", "expired"],
  withdrawable: ["ready", "expired"],
  ready: ["failed", "paid", "voided", "unknown"],
  failed: ["paidRetry"],
  unknown: ["failed", "voided"],
};

export function nextSimulationSteps(index: number) {
  return (branches[STEPS[index]?.id] ?? []).map(stepIndex);
}
