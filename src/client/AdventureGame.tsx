import { useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  AdventureMechanicDisplay,
  AdventureState,
  CombatState,
} from '../shared/game/adventure';
import type { RealtimeEvent } from '../shared/game/realtime';
import { coinsFromBronze, salePriceInBronze } from '../shared/game/economy';
import { attributeLimitForLevel, skillPurchaseCostForLevel } from '../shared/game/progression';
import { apiFetch } from './auth-client';
import './adventure.css';

interface CampaignParticipantView {
  id: string;
  userId: string;
  role: 'LEADER' | 'PLAYER';
  status: 'ACTIVE' | 'REMOVED';
  joinedAt: string;
}

interface CampaignInviteView {
  id: string;
  status: 'PENDING' | 'USED' | 'EXPIRED' | 'CANCELLED';
  expiresAt: string;
}

interface CampaignCharacterView {
  character: AdventureState['character'];
  controller?: {
    participantId: string;
    userId: string;
  };
}

interface CampaignRosterView {
  finalizedAt?: string;
  participants: CampaignParticipantView[];
  characters: CampaignCharacterView[];
}

interface GlobalCatalogCopyEntry {
  id: string;
  category: string;
  name: string;
  description: string;
  version: number;
  weightGrams?: number;
  basePriceBronze?: string;
  maxStack?: number;
  itemType?: string;
}

function survivalState(value: number, rules: AdventureState['survivalRules']) {
  if (value <= rules.criticalThreshold) return { label: 'Crítico', color: '#b94a48' };
  if (value <= rules.attentionThreshold) return { label: 'Necessidade elevada', color: '#d18a34' };
  if (value <= 80) return { label: 'Atenção', color: '#c9a33a' };
  return { label: 'Saudável', color: '#5f8157' };
}

function formatBronzeDisplay(amount: string): string {
  const coins = coinsFromBronze(BigInt(amount));
  return `${coins.diamond} diam. · ${coins.gold} ouro · ${coins.silver} prata · ${coins.bronze} bronze`;
}

function SurvivalPie({ label, value, rules }: {
  label: string;
  value: number;
  rules: AdventureState['survivalRules'];
}) {
  const percent = Math.max(0, Math.min(100, Math.round(value)));
  const state = survivalState(percent, rules);
  return (
    <div className="survival-indicator" role="img" aria-label={`${label}: ${percent}%, ${state.label}`}>
      <div
        className="survival-pie"
        style={{ background: `conic-gradient(${state.color} ${percent}%, #e6e0d3 ${percent}% 100%)` }}
      >
        <span>{percent}%</span>
      </div>
      <strong>{label}</strong>
      <small>{state.label}</small>
    </div>
  );
}

interface AdventureGameProps {
  initialAdventure: AdventureState;
  currentUserId: string;
  onCreateCharacter: () => void;
  onBack: () => void;
  onSignOut: () => void;
  onUpdate: (adventure: AdventureState) => void;
}

export default function AdventureGame({
  initialAdventure,
  currentUserId,
  onCreateCharacter,
  onBack,
  onSignOut,
  onUpdate,
}: AdventureGameProps) {
  const [adventure, setAdventure] = useState(initialAdventure);
  const [action, setAction] = useState('');
  const [sending, setSending] = useState(false);
  const [ending, setEnding] = useState(false);
  const [improvingAttribute, setImprovingAttribute] = useState<string>();
  const [improvingSkill, setImprovingSkill] = useState<string>();
  const [pendingAttributeImprovement, setPendingAttributeImprovement] = useState<{
    requestId: string;
    combatantId: string;
    attributeCode: string;
  }>();
  const [error, setError] = useState<string>();
  const [panel, setPanel] = useState<'sheet' | 'inventory'>();
  const [participants, setParticipants] = useState<CampaignParticipantView[]>([]);
  const [roster, setRoster] = useState<CampaignRosterView>();
  const [assignmentDraft, setAssignmentDraft] = useState<Record<string, string>>({});
  const [availableCharacters, setAvailableCharacters] = useState<AdventureState['character'][]>([]);
  const [characterToAttach, setCharacterToAttach] = useState('');
  const [selectedCharacterIds, setSelectedCharacterIds] = useState<string[]>([]);
  const [viewedCharacterId, setViewedCharacterId] = useState<string>();
  const [expandedCharacterId, setExpandedCharacterId] = useState<string>();
  const [savingRoster, setSavingRoster] = useState(false);
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [invites, setInvites] = useState<CampaignInviteView[]>([]);
  const [inviteLink, setInviteLink] = useState<string>();
  const [loadingMembers, setLoadingMembers] = useState(true);
  const [memberError, setMemberError] = useState<string>();
  const [realtimeStatus, setRealtimeStatus] = useState<'connecting' | 'connected' | 'reconnecting'>('connecting');
  const [combat, setCombat] = useState<CombatState>();
  const [combatLoading, setCombatLoading] = useState(false);
  const [newItemName, setNewItemName] = useState('');
  const [newItemDescription, setNewItemDescription] = useState('');
  const [newItemWeightGrams, setNewItemWeightGrams] = useState('');
  const [newItemPriceBronze, setNewItemPriceBronze] = useState('');
  const [newItemStock, setNewItemStock] = useState('');
  const [newItemMaxStack, setNewItemMaxStack] = useState('99');
  const [copyableCatalog, setCopyableCatalog] = useState<GlobalCatalogCopyEntry[]>([]);
  const [purchaseQuantities, setPurchaseQuantities] = useState<Record<string, string>>({});
  const [campaignSalePercent, setCampaignSalePercent] = useState(
    initialAdventure.economyRules.salePercent?.toString() ?? '',
  );
  const [campaignCarryDraft, setCampaignCarryDraft] = useState({
    attributeCode: initialAdventure.economyRules.carryCapacityRules?.attributeCode ?? '',
    baseCapacityGrams: initialAdventure.economyRules.carryCapacityRules?.baseCapacityGrams.toString() ?? '',
    gramsPerAttributePoint: initialAdventure.economyRules.carryCapacityRules?.gramsPerAttributePoint.toString() ?? '',
    comfortablePercent: initialAdventure.economyRules.carryCapacityRules?.comfortablePercent.toString() ?? '',
    elevatedPercent: initialAdventure.economyRules.carryCapacityRules?.elevatedPercent.toString() ?? '',
    overloadedPercent: initialAdventure.economyRules.carryCapacityRules?.overloadedPercent.toString() ?? '',
    allowOverload: initialAdventure.economyRules.carryCapacityRules?.allowOverload ?? false,
    maxLoadPercent: initialAdventure.economyRules.carryCapacityRules?.maxLoadPercent.toString() ?? '100',
  });
  const [manualWalletAmountBronze, setManualWalletAmountBronze] = useState('');
  const [manualWalletReason, setManualWalletReason] = useState('');
  const [manualWalletKind, setManualWalletKind] = useState<'RECEIVE' | 'SPEND'>('RECEIVE');
  const [pendingManualWalletOperation, setPendingManualWalletOperation] = useState<{
    requestId: string;
    combatantId: string;
    amountBronze: string;
    reason: string;
    kind: 'RECEIVE' | 'SPEND';
  }>();
  const [savingWallet, setSavingWallet] = useState(false);
  const historyEnd = useRef<HTMLDivElement>(null);
  const realtimeSequence = useRef(0);
  const realtimeSeen = useRef(new Set<string>());
  const realtimeReconnectTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    void loadCampaignMembers();
  }, [adventure.campaign.id]);

  useEffect(() => {
    void loadCombat();
  }, [adventure.session.id]);

  useEffect(() => {
    const campaignId = adventure.campaign.id;
    const abortController = new AbortController();
    let stopped = false;

    async function connect(): Promise<void> {
      setRealtimeStatus(realtimeSequence.current === 0 ? 'connecting' : 'reconnecting');
      try {
        const snapshotResponse = await apiFetch(
          `/api/adventures/${encodeURIComponent(adventure.session.id)}`,
        );
        const snapshotBody = await readResponse<{ adventure: AdventureState }>(snapshotResponse);
        applySnapshot(snapshotBody.adventure);
        await loadCombat();

        const response = await apiFetch(
          `/api/campaigns/${encodeURIComponent(campaignId)}/events`,
          { signal: abortController.signal },
        );
        if (!response.ok || !response.body) {
          throw new Error('O canal de sincronização não está disponível.');
        }
        setRealtimeStatus('connected');
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (!stopped) {
          const result = await reader.read();
          if (result.done) break;
          buffer += decoder.decode(result.value, { stream: true });
          const chunks = buffer.split('\n\n');
          buffer = chunks.pop() ?? '';
          for (const chunk of chunks) {
            for (const event of parseSseEvents(chunk)) {
              applyRealtimeEvent(event);
            }
          }
        }
      } catch (connectionError) {
        if (!stopped) setRealtimeStatus('reconnecting');
      }

      if (!stopped) {
        realtimeReconnectTimer.current = window.setTimeout(() => void connect(), 3000);
      }
    }

    function applySnapshot(next: AdventureState): void {
      setAdventure(next);
      onUpdate(next);
    }

    async function applyRealtimeEvent(event: RealtimeEvent): Promise<void> {
      if (realtimeSeen.current.has(event.id)) return;
      realtimeSeen.current.add(event.id);
      if (realtimeSeen.current.size > 500) {
        realtimeSeen.current = new Set(Array.from(realtimeSeen.current).slice(-250));
      }
      if (event.sequence <= realtimeSequence.current) return;
      if (event.sequence > realtimeSequence.current + 1 && realtimeSequence.current > 0) {
        setRealtimeStatus('reconnecting');
        await reconnectSnapshot();
        return;
      }
      realtimeSequence.current = event.sequence;

      if (
        event.type === 'ADVENTURE_SNAPSHOT' ||
        event.type === 'ADVENTURE_ACTION' ||
        event.type === 'ADVENTURE_ENDED'
      ) {
        const next = event.payload.adventure;
        if (isAdventureState(next)) applySnapshot(next);
      }
      if (
        event.type === 'CAMPAIGN_PARTICIPANT_JOINED' ||
        event.type === 'CAMPAIGN_PARTICIPANT_REMOVED' ||
        event.type === 'CAMPAIGN_ROSTER_UPDATED'
      ) {
        void loadCampaignMembers();
        if (event.type === 'CAMPAIGN_ROSTER_UPDATED') void reconnectSnapshot();
      }
      if (
        event.type === 'COMBAT_STARTED' ||
        event.type === 'COMBAT_TURN_ADVANCED' ||
        event.type === 'COMBAT_ACTION'
      ) {
        const nextCombat = event.payload.combat;
        if (isCombatState(nextCombat)) setCombat(nextCombat);
        const nextAdventure = event.payload.adventure;
        if (isAdventureState(nextAdventure)) applySnapshot(nextAdventure);
      }
      if (event.type === 'COMBAT_ENDED') {
        setCombat(undefined);
        void loadCombat();
      }
    }

    async function reconnectSnapshot(): Promise<void> {
      try {
        const response = await apiFetch(
          `/api/adventures/${encodeURIComponent(adventure.session.id)}`,
        );
        const body = await readResponse<{ adventure: AdventureState }>(response);
        applySnapshot(body.adventure);
        void loadCombat();
        void loadCampaignMembers();
        setRealtimeStatus('connected');
      } catch {
        setRealtimeStatus('reconnecting');
      }
    }

    void connect();
    return () => {
      stopped = true;
      abortController.abort();
      if (realtimeReconnectTimer.current) {
        window.clearTimeout(realtimeReconnectTimer.current);
      }
    };
  }, [adventure.campaign.id, adventure.session.id]);

  useEffect(() => {
    historyEnd.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [adventure.messages.length]);

  async function sendAction(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const playerAction = action.trim();
    if (selectedCharacterIds.length === 0 || !playerAction || sending || adventure.session.status !== 'ACTIVE') {
      return;
    }
    const activeCombatantId = selectedCharacterIds[0];

    setSending(true);
    setError(undefined);
    try {
      const requestId = globalThis.crypto.randomUUID();
      const activeCombatant = combat?.combatants.find((item) => item.id === activeCombatantId);
      if (
        combat?.status === 'ACTIVE' &&
        activeCombatant &&
        (activeCombatant.kind === 'NPC' || activeCombatant.kind === 'MONSTER')
      ) {
        const response = await apiFetch(
          `/api/adventures/${encodeURIComponent(adventure.session.id)}/combat/actions`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              action: playerAction,
              combatantId: activeCombatantId,
              requestId,
            }),
          },
        );
        const body = await readResponse<{ combat: CombatState }>(response);
        setCombat(body.combat);
      } else {
        const response = await apiFetch(
          `/api/adventures/${encodeURIComponent(adventure.session.id)}/actions`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              action: playerAction,
              combatantId: activeCombatantId,
              combatantIds: selectedCharacterIds,
              requestId,
            }),
          },
        );
        const body = await readResponse<{ adventure: AdventureState }>(response);
        setAdventure(body.adventure);
        onUpdate(body.adventure);
      }
      setAction('');
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : 'Não foi possível enviar a ação.');
    } finally {
      setSending(false);
    }
  }

  async function endAdventure(): Promise<void> {
    setEnding(true);
    setError(undefined);
    try {
      const response = await apiFetch(
        `/api/adventures/${encodeURIComponent(adventure.session.id)}/end`,
        { method: 'POST' },
      );
      const body = await readResponse<{ adventure: AdventureState }>(response);
      setAdventure(body.adventure);
      onUpdate(body.adventure);
    } catch (endError) {
      setError(endError instanceof Error ? endError.message : 'Não foi possível encerrar a aventura.');
    } finally {
      setEnding(false);
    }
  }

  async function createCampaignItem(): Promise<void> {
    const name = newItemName.trim();
    if (!name) return;
    try {
      const response = await apiFetch(
        `/api/campaigns/${encodeURIComponent(adventure.campaign.id)}/items`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name,
            description: newItemDescription.trim(),
            category: 'GERAL',
            weightGrams: newItemWeightGrams ? Number(newItemWeightGrams) : undefined,
            basePriceBronze: newItemPriceBronze || undefined,
            availableQuantity: newItemStock ? Number(newItemStock) : undefined,
            maxStack: Number(newItemMaxStack),
            itemType: 'GENERAL',
          }),
        },
      );
      const body = await readResponse<{ item: { id: string } }>(response);
      if (body.item) {
        setNewItemName('');
        setNewItemDescription('');
        setNewItemWeightGrams('');
        setNewItemPriceBronze('');
        setNewItemStock('');
        const adventureResponse = await apiFetch(
          `/api/adventures/${encodeURIComponent(adventure.session.id)}`,
        );
        const adventureBody = await readResponse<{ adventure: AdventureState }>(adventureResponse);
        setAdventure(adventureBody.adventure);
        onUpdate(adventureBody.adventure);
      }
    } catch (itemError) {
      setMemberError(itemError instanceof Error ? itemError.message : 'Não foi possível cadastrar o item.');
    }
  }

  async function loadCopyableCatalog(): Promise<void> {
    try {
      const response = await apiFetch(
        `/api/campaigns/${encodeURIComponent(adventure.campaign.id)}/catalog`,
      );
      const body = await readResponse<{ entries: GlobalCatalogCopyEntry[] }>(response);
      setCopyableCatalog(body.entries.filter((entry) => entry.category !== 'EXP e progressão'));
    } catch (catalogError) {
      setMemberError(catalogError instanceof Error ? catalogError.message : 'Não foi possível carregar o catálogo global.');
    }
  }

  async function copyCampaignCatalogEntry(entryId: string): Promise<void> {
    try {
      const response = await apiFetch(
        `/api/campaigns/${encodeURIComponent(adventure.campaign.id)}/catalog/${encodeURIComponent(entryId)}/copy`,
        { method: 'POST' },
      );
      await readResponse<{ item: AdventureState['campaignItems'][number] }>(response);
      await loadCopyableCatalog();
      const latest = await apiFetch(`/api/adventures/${encodeURIComponent(adventure.session.id)}`);
      const body = await readResponse<{ adventure: AdventureState }>(latest);
      setAdventure(body.adventure);
      onUpdate(body.adventure);
    } catch (copyError) {
      setMemberError(copyError instanceof Error ? copyError.message : 'Não foi possível copiar o conteúdo.');
    }
  }

  async function purchaseCampaignItem(itemId: string): Promise<void> {
    const quantity = Number(purchaseQuantities[itemId] ?? '1');
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      setMemberError('Informe uma quantidade inteira positiva.');
      return;
    }

    try {
      const response = await apiFetch(
        `/api/adventures/${encodeURIComponent(adventure.session.id)}/purchase`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            combatantId: activeCharacter.id,
            itemId,
            quantity,
            requestId: crypto.randomUUID(),
          }),
        },
      );
      const body = await readResponse<{ adventure: AdventureState }>(response);
      setAdventure(body.adventure);
      onUpdate(body.adventure);
      setMemberError(undefined);
    } catch (purchaseError) {
      setMemberError(purchaseError instanceof Error ? purchaseError.message : 'Não foi possível concluir a compra.');
    }
  }

  async function saveCampaignEconomy(): Promise<void> {
    const attributeCode = campaignCarryDraft.attributeCode.trim();
    try {
      const response = await apiFetch(
        `/api/campaigns/${encodeURIComponent(adventure.campaign.id)}/economy`,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ...(campaignSalePercent === '' ? {} : { salePercent: Number(campaignSalePercent) }),
            carryCapacityRules: attributeCode
              ? {
                  attributeCode,
                  baseCapacityGrams: Number(campaignCarryDraft.baseCapacityGrams),
                  gramsPerAttributePoint: Number(campaignCarryDraft.gramsPerAttributePoint),
                  comfortablePercent: Number(campaignCarryDraft.comfortablePercent),
                  elevatedPercent: Number(campaignCarryDraft.elevatedPercent),
                  overloadedPercent: Number(campaignCarryDraft.overloadedPercent),
                  allowOverload: campaignCarryDraft.allowOverload,
                  maxLoadPercent: campaignCarryDraft.allowOverload
                    ? Number(campaignCarryDraft.maxLoadPercent)
                    : 100,
                }
              : null,
          }),
        },
      );
      await readResponse<{ rules: AdventureState['economyRules'] }>(response);
      const latest = await apiFetch(`/api/adventures/${encodeURIComponent(adventure.session.id)}`);
      const body = await readResponse<{ adventure: AdventureState }>(latest);
      setAdventure(body.adventure);
      onUpdate(body.adventure);
      setMemberError(undefined);
    } catch (economyError) {
      setMemberError(economyError instanceof Error ? economyError.message : 'Não foi possível salvar a economia da campanha.');
    }
  }

  async function saveManualWalletOperation(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (savingWallet) return;
    const operation = pendingManualWalletOperation ?? {
      requestId: crypto.randomUUID(),
      combatantId: activeCharacter.id,
      amountBronze: manualWalletAmountBronze,
      reason: manualWalletReason.trim(),
      kind: manualWalletKind,
    };
    if (!/^\d{1,19}$/.test(operation.amountBronze) ||
      BigInt(operation.amountBronze) <= 0n ||
      BigInt(operation.amountBronze) > 9_223_372_036_854_775_807n ||
      operation.reason.length < 2) {
      setMemberError('Informe bronzes positivos e um motivo válido.');
      return;
    }
    setPendingManualWalletOperation(operation);
    setSavingWallet(true);
    try {
      const response = await apiFetch(
        `/api/adventures/${encodeURIComponent(adventure.session.id)}/wallet`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            combatantId: operation.combatantId,
            amountBronze: operation.amountBronze,
            kind: operation.kind,
            reason: operation.reason,
            requestId: operation.requestId,
          }),
        },
      );
      const body = await readResponse<{ adventure: AdventureState }>(response);
      setAdventure(body.adventure);
      onUpdate(body.adventure);
      setManualWalletAmountBronze('');
      setManualWalletReason('');
      setPendingManualWalletOperation(undefined);
      setMemberError(undefined);
    } catch (walletError) {
      setMemberError(walletError instanceof Error ? walletError.message : 'Não foi possível registrar a operação.');
    } finally {
      setSavingWallet(false);
    }
  }

  async function improveAttribute(attributeCode: string): Promise<void> {
    if (improvingAttribute) return;
    const operation = pendingAttributeImprovement?.combatantId === activeCharacter.id &&
      pendingAttributeImprovement.attributeCode === attributeCode
      ? pendingAttributeImprovement
      : {
          requestId: crypto.randomUUID(),
          combatantId: activeCharacter.id,
          attributeCode,
        };
    setPendingAttributeImprovement(operation);
    setImprovingAttribute(attributeCode);
    setError(undefined);
    try {
      const response = await apiFetch(
        `/api/adventures/${encodeURIComponent(adventure.session.id)}/attributes`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            combatantId: operation.combatantId,
            attributeCode: operation.attributeCode,
            requestId: operation.requestId,
          }),
        },
      );
      const body = await readResponse<{ adventure: AdventureState }>(response);
      setAdventure(body.adventure);
      onUpdate(body.adventure);
      setPendingAttributeImprovement(undefined);
    } catch (improvementError) {
      setError(improvementError instanceof Error
        ? improvementError.message
        : 'Não foi possível aprimorar o atributo.');
    } finally {
      setImprovingAttribute(undefined);
    }
  }

  async function improveSkill(skillCode: string): Promise<void> {
    if (improvingSkill) return;
    setImprovingSkill(skillCode);
    setError(undefined);
    try {
      const response = await apiFetch(
        `/api/adventures/${encodeURIComponent(adventure.session.id)}/skills`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            combatantId: activeCharacter.id,
            skillCode,
            requestId: crypto.randomUUID(),
          }),
        },
      );
      const body = await readResponse<{ adventure: AdventureState }>(response);
      setAdventure(body.adventure);
      onUpdate(body.adventure);
    } catch (skillError) {
      setError(skillError instanceof Error ? skillError.message : 'Não foi possível aprimorar a perícia.');
    } finally {
      setImprovingSkill(undefined);
    }
  }

  async function loadCombat(): Promise<void> {
    setCombatLoading(true);
    try {
      const response = await apiFetch(
        `/api/adventures/${encodeURIComponent(adventure.session.id)}/combat`,
      );
      const body = await readResponse<{ combat: CombatState | null }>(response);
      setCombat(body.combat ?? undefined);
    } catch {
      setCombat(undefined);
    } finally {
      setCombatLoading(false);
    }
  }

  async function advanceCombat(): Promise<void> {
    setCombatLoading(true);
    setError(undefined);
    try {
      const response = await apiFetch(
        `/api/adventures/${encodeURIComponent(adventure.session.id)}/combat/advance`,
        { method: 'POST' },
      );
      const body = await readResponse<{ combat: CombatState }>(response);
      setCombat(body.combat);
    } catch (combatError) {
      setError(combatError instanceof Error ? combatError.message : 'Não foi possível avançar o turno.');
    } finally {
      setCombatLoading(false);
    }
  }

  async function loadCampaignMembers(): Promise<void> {
    setLoadingMembers(true);
    setMemberError(undefined);
    try {
      const [rosterResponse, charactersResponse] = await Promise.all([
        apiFetch(`/api/campaigns/${encodeURIComponent(adventure.campaign.id)}/roster`),
        apiFetch('/api/characters'),
      ]);
      const rosterBody = await readResponse<{ roster: CampaignRosterView }>(rosterResponse);
      const charactersBody = await readResponse<{ characters: AdventureState['character'][] }>(charactersResponse);
      setRoster(rosterBody.roster);
      setParticipants(rosterBody.roster.participants);
      setAvailableCharacters(charactersBody.characters);
      setAssignmentDraft((current) => Object.fromEntries(
        rosterBody.roster.characters.map(({ character, controller }) => [
          character.id,
          rosterBody.roster.participants.some(
            (participant) => participant.id === current[character.id],
          )
            ? current[character.id]
            : rosterBody.roster.participants.some(
                (participant) => participant.id === controller?.participantId,
              )
              ? controller?.participantId ?? ''
              : '',
        ]),
      ));
      setCharacterToAttach((current) =>
        charactersBody.characters.some((character) => character.id === current)
          ? current
          : charactersBody.characters[0]?.id ?? '',
      );
      if (rosterBody.roster.participants.find((participant) => participant.userId === currentUserId)?.role === 'LEADER') {
        const inviteResponse = await apiFetch(
          `/api/campaigns/${encodeURIComponent(adventure.campaign.id)}/invites`,
        );
        const inviteBody = await readResponse<{ invites: CampaignInviteView[] }>(inviteResponse);
        setInvites(inviteBody.invites);
      } else {
        setInvites([]);
      }
    } catch (loadError) {
      setMemberError(loadError instanceof Error ? loadError.message : 'Não foi possível carregar os participantes.');
    } finally {
      setLoadingMembers(false);
    }
  }

  async function createInvite(): Promise<void> {
    if (creatingInvite || !isLeader) {
      return;
    }
    setCreatingInvite(true);
    setMemberError(undefined);
    try {
      const response = await apiFetch(
        `/api/campaigns/${encodeURIComponent(adventure.campaign.id)}/invites`,
        { method: 'POST' },
      );
      const body = await readResponse<{ token: string; invite: CampaignInviteView }>(response);
      const url = new URL(window.location.href);
      url.hash = `invite=${encodeURIComponent(body.token)}`;
      setInviteLink(url.toString());
      setInviteCopied(false);
      await loadCampaignMembers();
    } catch (createError) {
      setMemberError(createError instanceof Error ? createError.message : 'Não foi possível criar o convite.');
    } finally {
      setCreatingInvite(false);
    }
  }

  async function copyInviteLink(): Promise<void> {
    if (!inviteLink) {
      return;
    }
    try {
      await navigator.clipboard.writeText(inviteLink);
      setInviteCopied(true);
      setMemberError(undefined);
    } catch {
      setMemberError('Não foi possível copiar automaticamente. Selecione e copie o link exibido.');
    }
  }

  function scrollToRoster(): void {
    document.getElementById('campaign-roster')?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  }

  async function attachCharacter(): Promise<void> {
    if (!characterToAttach) {
      return;
    }
    setMemberError(undefined);
    try {
      await readResponse(await apiFetch(
        `/api/campaigns/${encodeURIComponent(adventure.campaign.id)}/characters`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ characterId: characterToAttach }),
        },
      ));
      const adventureResponse = await apiFetch(
        `/api/adventures/${encodeURIComponent(adventure.session.id)}`,
      );
      const body = await readResponse<{ adventure: AdventureState }>(adventureResponse);
      setAdventure(body.adventure);
      onUpdate(body.adventure);
      await loadCampaignMembers();
    } catch (attachError) {
      setMemberError(attachError instanceof Error ? attachError.message : 'Não foi possível adicionar a ficha.');
    }
  }

  async function confirmRoster(): Promise<void> {
    if (!roster || roster.finalizedAt || !isLeader) {
      return;
    }
    const assignments = roster.characters.map(({ character }) => ({
      combatantId: character.id,
      participantId: assignmentDraft[character.id] ?? '',
    }));
    if (assignments.some((assignment) => !assignment.participantId)) {
      setMemberError('Atribua todas as fichas antes de confirmar.');
      return;
    }
    if (!window.confirm('Confirmar a distribuição? Ela não poderá ser alterada depois.')) {
      return;
    }

    setSavingRoster(true);
    setMemberError(undefined);
    try {
      const response = await apiFetch(
        `/api/campaigns/${encodeURIComponent(adventure.campaign.id)}/roster`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ assignments }),
        },
      );
      const body = await readResponse<{ roster: CampaignRosterView }>(response);
      setRoster(body.roster);
      setParticipants(body.roster.participants);
    } catch (configureError) {
      setMemberError(configureError instanceof Error ? configureError.message : 'Não foi possível confirmar a distribuição.');
      await loadCampaignMembers();
    } finally {
      setSavingRoster(false);
    }
  }

  async function cancelInvite(inviteId: string): Promise<void> {
    setMemberError(undefined);
    try {
      const response = await apiFetch(
        `/api/campaigns/${encodeURIComponent(adventure.campaign.id)}/invites/${encodeURIComponent(inviteId)}`,
        { method: 'DELETE' },
      );
      await readResponse<{ invite: CampaignInviteView }>(response);
      await loadCampaignMembers();
    } catch (cancelError) {
      setMemberError(cancelError instanceof Error ? cancelError.message : 'Não foi possível cancelar o convite.');
    }
  }

  async function removeParticipant(participantId: string): Promise<void> {
    setMemberError(undefined);
    try {
      const response = await apiFetch(
        `/api/campaigns/${encodeURIComponent(adventure.campaign.id)}/participants/${encodeURIComponent(participantId)}`,
        { method: 'DELETE' },
      );
      await readResponse<{ participant: CampaignParticipantView }>(response);
      await loadCampaignMembers();
    } catch (removeError) {
      setMemberError(removeError instanceof Error ? removeError.message : 'Não foi possível remover o participante.');
    }
  }

  const hpPercent = Math.max(
    0,
    Math.min(
      100,
      ((adventure.combatants.find((character) => character.id === selectedCharacterIds[0])?.currentHp ??
        adventure.character.currentHp) /
        (adventure.combatants.find((character) => character.id === selectedCharacterIds[0])?.maxHp ??
          adventure.character.maxHp)) *
        100,
    ),
  );
  const isLeader = participants.some(
    (participant) => participant.userId === currentUserId && participant.role === 'LEADER',
  );
  const controlledCharacters = roster?.characters.filter(({ character, controller }) =>
    character.kind === 'PLAYER' &&
    (isLeader || controller?.userId === currentUserId),
  ) ?? [];
  const activeCharacter =
    adventure.combatants.find((character) => character.id === viewedCharacterId) ??
    adventure.character;
  const activeInventory =
    adventure.combatantInventories[activeCharacter.id] ?? adventure.inventory;
  const activeCharacterController = roster?.characters.find(
    ({ character }) => character.id === activeCharacter.id,
  )?.controller;
  const canControlActiveCharacter =
    isLeader || activeCharacterController?.userId === currentUserId;
  const canPurchaseForActiveCharacter =
    canControlActiveCharacter;

  useEffect(() => {
    if (isLeader) void loadCopyableCatalog();
  }, [adventure.campaign.id, isLeader]);

  useEffect(() => {
    const rules = adventure.economyRules;
    setCampaignSalePercent(rules.salePercent?.toString() ?? '');
    setCampaignCarryDraft({
      attributeCode: rules.carryCapacityRules?.attributeCode ?? '',
      baseCapacityGrams: rules.carryCapacityRules?.baseCapacityGrams.toString() ?? '',
      gramsPerAttributePoint: rules.carryCapacityRules?.gramsPerAttributePoint.toString() ?? '',
      comfortablePercent: rules.carryCapacityRules?.comfortablePercent.toString() ?? '',
      elevatedPercent: rules.carryCapacityRules?.elevatedPercent.toString() ?? '',
      overloadedPercent: rules.carryCapacityRules?.overloadedPercent.toString() ?? '',
      allowOverload: rules.carryCapacityRules?.allowOverload ?? false,
      maxLoadPercent: rules.carryCapacityRules?.maxLoadPercent.toString() ?? '100',
    });
  }, [adventure.economyRules]);

  const selectableCharacters = combat?.status === 'ACTIVE'
    ? adventure.combatants.filter((character) => {
        if (character.id !== combat.activeCombatantId) return false;
        if (character.kind === 'PLAYER') {
          return isLeader || controlledCharacters.some(({ character: controlled }) => controlled.id === character.id);
        }
        return isLeader;
      })
    : controlledCharacters.map(({ character }) => character);

  useEffect(() => {
    const allowedIds = selectableCharacters.map((character) => character.id);
    setSelectedCharacterIds((current) =>
      combat?.status === 'ACTIVE'
        ? allowedIds.filter((id) => id === current[0] || id === combat.activeCombatantId)
        : allowedIds.filter((id) => current.includes(id)).length > 0
          ? allowedIds.filter((id) => current.includes(id))
          : allowedIds,
    );
  }, [roster, participants, currentUserId, combat?.activeCombatantId, combat?.status]);

  useEffect(() => {
    setViewedCharacterId((current) =>
      adventure.combatants.some((character) => character.id === current)
        ? current
        : adventure.combatants[0]?.id,
    );
  }, [adventure.combatants]);

  return (
    <main className="game-shell">
      <header className="game-header">
        <button className="adventure-back" type="button" onClick={onBack}>
          ← Aventuras
        </button>
        <span
          className={`realtime-status realtime-status-${realtimeStatus}`}
          role="status"
          title={
            realtimeStatus === 'connected'
              ? 'Sincronização em tempo real ativa'
              : realtimeStatus === 'reconnecting'
                ? 'Reconectando a sincronização'
                : 'Conectando à sincronização'
          }
        >
          <span aria-hidden="true" />
          {realtimeStatus === 'connected'
            ? 'Sincronizado'
            : realtimeStatus === 'reconnecting'
              ? 'Reconectando'
              : 'Conectando'}
        </span>
        <div className="game-title">
          <span className="adventure-brand">MESTRE DE BOLSO</span>
          <strong>{adventure.campaign.name}</strong>
        </div>
        <button
          className="game-end-button"
          type="button"
          onClick={() => void endAdventure()}
          disabled={
            ending ||
            adventure.session.status === 'ENDED' ||
            participants.find((participant) => participant.userId === currentUserId)?.role !== 'LEADER'
          }
        >
          {adventure.session.status === 'ENDED' ? 'Aventura encerrada' : ending ? 'Encerrando…' : 'Encerrar'}
        </button>
        <button className="account-signout" type="button" onClick={onSignOut}>Sair</button>
      </header>

      <section className="game-statusbar">
        <div className="game-hero">
          <span className="game-avatar" aria-hidden="true">
            {activeCharacter.name.slice(0, 1).toLocaleUpperCase()}
          </span>
          <span className="game-hero-name">
            <strong>{activeCharacter.name}</strong>
            <small>Nível {activeCharacter.level} · Defesa {activeCharacter.defense}</small>
          </span>
        </div>
        <div className="game-hp" aria-label={`HP ${activeCharacter.currentHp} de ${activeCharacter.maxHp}`}>
          <span>
            <strong>HP</strong>
            {activeCharacter.currentHp} / {activeCharacter.maxHp}
          </span>
          <div className="hp-track">
            <span style={{ width: `${hpPercent}%` }} />
          </div>
        </div>
        <div className="game-panel-actions">
          <button
            type="button"
            className={panel === 'sheet' ? 'is-selected' : ''}
            onClick={() => setPanel(panel === 'sheet' ? undefined : 'sheet')}
          >
            Ficha
          </button>
          <button
            type="button"
            className={panel === 'inventory' ? 'is-selected' : ''}
            onClick={() => setPanel(panel === 'inventory' ? undefined : 'inventory')}
          >
            Inventário
          </button>
        </div>
      </section>
      <section className="character-selector" aria-label="Selecionar personagem">
        <span className="adventure-kicker">PERSONAGENS DA CAMPANHA</span>
        <div>
          {adventure.combatants.filter((character) => character.kind === 'PLAYER').map((character) => {
            const controller = roster?.characters.find(
              (entry) => entry.character.id === character.id,
            )?.controller;
            const controlled = isLeader || controller?.userId === currentUserId;
            return (
              <button
                type="button"
                key={character.id}
                className={[
                  'character-selector-item',
                  viewedCharacterId === character.id ? 'is-selected' : '',
                  controlled ? 'is-controlled' : '',
                ].filter(Boolean).join(' ')}
                onClick={() => setViewedCharacterId(character.id)}
              >
                <strong>{character.name}</strong>
                <small>
                  {controlled ? 'Seu personagem' : 'Outro participante'} · HP {character.currentHp}/{character.maxHp}
                </small>
              </button>
            );
          })}
        </div>
      </section>

      {adventure.storageMode === 'memory' && (
        <p className="game-storage-warning">
          Esta aventura está em memória temporária. Configure Supabase para preservá-la após reiniciar o servidor.
        </p>
      )}
      <section className="campaign-items-panel" aria-label="Itens da campanha">
        <div>
          <span className="adventure-kicker">CATÁLOGO DA CAMPANHA</span>
          <h2>Itens disponíveis</h2>
        </div>
        {memberError && <p className="adventure-error" role="alert">{memberError}</p>}
        <div className="campaign-item-list">
          {adventure.campaignItems.map((item) => (
            <div key={item.id}>
              <strong>{item.name}</strong>
              <small>
                {item.category}
                {item.description ? ` · ${item.description}` : ''}
                {item.weightGrams === undefined ? ' · peso não configurado' : ` · ${item.weightGrams} g`}
              </small>
              <small>
                {item.basePriceBronze === undefined
                  ? 'Preço não configurado'
                  : `${formatBronzeDisplay(item.basePriceBronze)} · ${item.basePriceBronze} bronzes`}
                {item.availableQuantity === undefined
                  ? ' · estoque ilimitado'
                  : ` · estoque ${item.availableQuantity}`}
              </small>
              {item.basePriceBronze !== undefined && (
                <small>
                  Venda estimada: {formatBronzeDisplay(salePriceInBronze(
                    BigInt(item.basePriceBronze),
                    item.sellPercent ?? adventure.economyRules.salePercent ??
                      adventure.economySettings.defaultSalePercent,
                  ).toString())}
                  {' '}({item.sellPercent ?? adventure.economyRules.salePercent ??
                    adventure.economySettings.defaultSalePercent}%)
                </small>
              )}
              {canPurchaseForActiveCharacter && item.basePriceBronze !== undefined && (
                <div className="campaign-item-form">
                  <input
                    type="number"
                    min="1"
                    max={item.maxStack}
                    value={purchaseQuantities[item.id] ?? '1'}
                    onChange={(event) => setPurchaseQuantities((current) => ({
                      ...current,
                      [item.id]: event.target.value,
                    }))}
                    aria-label={`Quantidade de ${item.name}`}
                  />
                  <button
                    type="button"
                    className="adventure-secondary"
                    onClick={() => void purchaseCampaignItem(item.id)}
                  >
                    Comprar para {activeCharacter.name}
                  </button>
                </div>
              )}
            </div>
          ))}
          {isLeader && (
            <>
              <h3>Regras econômicas da campanha</h3>
              <p>Deixe o percentual em branco para herdar o global. A capacidade não recebe fórmula padrão.</p>
              <div className="campaign-item-form campaign-economy-form">
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  value={campaignSalePercent}
                  onChange={(event) => setCampaignSalePercent(event.target.value)}
                  placeholder={`Venda global: ${adventure.economySettings.defaultSalePercent}%`}
                  aria-label="Percentual de venda da campanha"
                />
                <input
                  value={campaignCarryDraft.attributeCode}
                  onChange={(event) => setCampaignCarryDraft((current) => ({
                    ...current,
                    attributeCode: event.target.value,
                  }))}
                  placeholder="Atributo de capacidade (vazio = herdar global)"
                  aria-label="Atributo para capacidade de carga"
                />
                {([
                  ['baseCapacityGrams', 'Capacidade-base (g)'],
                  ['gramsPerAttributePoint', 'Gramas por ponto'],
                  ['comfortablePercent', 'Confortável (%)'],
                  ['elevatedPercent', 'Elevada (%)'],
                  ['overloadedPercent', 'Sobrecarregada (%)'],
                ] as const).map(([key, label]) => (
                  <input
                    key={key}
                    type="number"
                    min="0"
                    step="1"
                    value={campaignCarryDraft[key]}
                    onChange={(event) => setCampaignCarryDraft((current) => ({
                      ...current,
                      [key]: event.target.value,
                    }))}
                    placeholder={label}
                    aria-label={label}
                  />
                ))}
                <label>
                  <input
                    type="checkbox"
                    checked={campaignCarryDraft.allowOverload}
                    onChange={(event) => setCampaignCarryDraft((current) => ({
                      ...current,
                      allowOverload: event.target.checked,
                      maxLoadPercent: event.target.checked
                        ? (current.maxLoadPercent === '100' ? '150' : current.maxLoadPercent)
                        : '100',
                    }))}
                  />
                  Permitir exceder 100%
                </label>
                {campaignCarryDraft.allowOverload && (
                  <input
                    type="number"
                    min="101"
                    step="1"
                    value={campaignCarryDraft.maxLoadPercent}
                    onChange={(event) => setCampaignCarryDraft((current) => ({
                      ...current,
                      maxLoadPercent: event.target.value,
                    }))}
                    placeholder="Limite absoluto (%)"
                    aria-label="Limite absoluto de carga"
                  />
                )}
                <button type="button" className="adventure-secondary" onClick={() => void saveCampaignEconomy()}>
                  Salvar regras econômicas
                </button>
              </div>
            </>
          )}
          {adventure.campaignItems.length === 0 && <p>Nenhum item cadastrado nesta campanha.</p>}
        </div>
        {isLeader && (
          <>
            <h3>Adicionar item à campanha</h3>
            <div className="campaign-item-form">
              <input
                value={newItemName}
                onChange={(event) => setNewItemName(event.target.value)}
                placeholder="Nome do item"
                maxLength={80}
              />
              <input
                value={newItemDescription}
                onChange={(event) => setNewItemDescription(event.target.value)}
                placeholder="Descrição"
                maxLength={5000}
              />
              <input
                type="number"
                min="0"
                step="1"
                value={newItemWeightGrams}
                onChange={(event) => setNewItemWeightGrams(event.target.value)}
                placeholder="Peso (g)"
              />
              <input
                inputMode="numeric"
                pattern="[0-9]*"
                value={newItemPriceBronze}
                onChange={(event) => setNewItemPriceBronze(event.target.value)}
                placeholder="Preço em bronzes"
              />
              <input
                type="number"
                min="0"
                step="1"
                value={newItemStock}
                onChange={(event) => setNewItemStock(event.target.value)}
                placeholder="Estoque (vazio = ilimitado)"
              />
              <input
                type="number"
                min="1"
                step="1"
                value={newItemMaxStack}
                onChange={(event) => setNewItemMaxStack(event.target.value)}
                placeholder="Limite por pilha"
              />
              <button type="button" className="adventure-secondary" onClick={() => void createCampaignItem()}>
                Cadastrar item
              </button>
            </div>
            {copyableCatalog.length > 0 && (
              <div className="campaign-item-list">
                <h3>Copiar itens do catálogo global</h3>
                {copyableCatalog.map((entry) => (
                  <div key={entry.id}>
                    <strong>{entry.name}</strong>
                    <small>{entry.category} · v{entry.version ?? 1}</small>
                    <button
                      type="button"
                      className="adventure-secondary"
                      onClick={() => void copyCampaignCatalogEntry(entry.id)}
                    >
                      Copiar para a campanha
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </section>
      <section className="combat-panel" aria-label="Sistema de combate">
        <div className="combat-panel-heading">
          <div>
            <span className="adventure-kicker">COMBATE</span>
            <h2>{combat?.status === 'ACTIVE' ? `Rodada ${combat.round}` : 'Modo narrativo livre'}</h2>
          </div>
        </div>

        {combat?.status === 'ACTIVE' && (
          <>
            <div className="initiative-order">
              {combat.initiativeOrder.map((combatantId, index) => {
                const combatant = combat.combatants.find((item) => item.id === combatantId);
                if (!combatant) return null;
                const controller = participants.find(
                  (participant) => participant.userId === combatant.controllerUserId,
                );
                return (
                  <div
                    key={combatant.id}
                    className={`initiative-combatant${combatant.id === combat.activeCombatantId ? ' is-active' : ''}`}
                  >
                    <span className="initiative-position">{index + 1}</span>
                    <div>
                      <strong>{combatant.name}</strong>
                      <small>
                        {combatant.status === 'DEAD'
                          ? 'Morto'
                          : combatant.status === 'INCAPACITATED'
                            ? 'Incapacitado'
                            : combatant.kind === 'PLAYER'
                              ? controller ? `Controlado por jogador ${controller.userId.slice(0, 8)}`
                                : 'Ficha sem controlador'
                              : combatant.kind === 'NPC' ? 'NPC · Liderança necessária'
                                : 'Criatura · Liderança necessária'}
                      </small>
                    </div>
                    <div className="initiative-hp">
                      <span>INIT {combatant.initiative}</span>
                      <strong>{combatant.currentHp}/{combatant.maxHp} HP</strong>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="combat-turn-footer">
              {(() => {
                const active = combat.combatants.find((item) => item.id === combat.activeCombatantId);
                if (!active) return <strong>Nenhum combatente ativo.</strong>;
                const canAct = active.kind !== 'PLAYER'
                  ? isLeader
                  : isLeader || active.controllerUserId === currentUserId;
                return (
                  <>
                    <strong>Agindo agora: {active.name}</strong>
                    {active.kind === 'PLAYER' && (
                      <button
                        type="button"
                        className="adventure-secondary"
                        onClick={() => void advanceCombat()}
                        disabled={combatLoading || !canAct}
                        title={!canAct ? 'Somente o jogador controlador ou o líder pode avançar.' : undefined}
                      >
                        Encerrar turno
                      </button>
                    )}
                  </>
                );
              })()}
            </div>

            {combat.history.length > 0 && (
              <div className="combat-history">
                <strong>Histórico da rodada</strong>
                {combat.history.slice(-8).reverse().map((entry) => (
                  <p key={entry.id}>
                    <span>R{entry.round} · {entry.combatantName}</span> {entry.action}
                  </p>
                ))}
              </div>
            )}
          </>
        )}
      </section>
      <section className="campaign-preparation" aria-labelledby="campaign-preparation-title">
        <div className="campaign-preparation-copy">
          <span className="adventure-step-label">JOGUE COM SEU GRUPO</span>
          <h2 id="campaign-preparation-title">
            {roster?.finalizedAt ? 'Grupo da campanha' : 'Prepare o grupo'}
          </h2>
          <p>
            {roster?.finalizedAt
              ? `${participants.length} participante(s) · ${roster.characters.length} ficha(s) distribuída(s).`
              : 'Convide os jogadores e adicione as fichas de cada participante antes de confirmar a distribuição.'}
          </p>
        </div>
        <div className="campaign-preparation-actions">
          {!roster?.finalizedAt && (
            <button
              className="adventure-primary"
              type="button"
              onClick={() => void createInvite()}
              disabled={!isLeader || creatingInvite}
              title={!isLeader ? 'Somente o líder pode convidar jogadores.' : undefined}
            >
              {creatingInvite ? 'Criando convite…' : 'Convidar jogadores'}
            </button>
          )}
          {!roster?.finalizedAt && (
            <button className="adventure-secondary" type="button" onClick={scrollToRoster}>
              Adicionar fichas
            </button>
          )}
          {roster?.finalizedAt && (
            <button className="adventure-secondary" type="button" onClick={scrollToRoster}>
              Ver fichas e participantes
            </button>
          )}
        </div>
        {inviteLink && !roster?.finalizedAt && (
          <div className="campaign-invite-share">
            <label className="adventure-field" htmlFor="campaign-invite-link">
              Link de convite · válido por 7 dias e para um jogador
              <input
                id="campaign-invite-link"
                readOnly
                value={inviteLink}
                onFocus={(event) => event.currentTarget.select()}
              />
            </label>
            <button
              className="adventure-secondary"
              type="button"
              onClick={() => void copyInviteLink()}
            >
              {inviteCopied ? 'Link copiado' : 'Copiar link'}
            </button>
          </div>
        )}
        {memberError && <p className="adventure-error" role="alert">{memberError}</p>}
        {roster && !roster.finalizedAt && (
          <p className="campaign-setup-status" role="status">
            {roster.characters.length} ficha(s) adicionada(s) · distribuição ainda não confirmada
          </p>
        )}
      </section>
      {error && <p className="adventure-error game-error" role="alert">{error}</p>}

      <div className="game-layout">
        <section className="game-journal" aria-label="Diário da aventura">
          <div className="journal-heading">
            <div>
              <span className="adventure-kicker">DIÁRIO DA JORNADA</span>
              <h1>{adventure.session.theme}</h1>
            </div>
            <span className={`session-status${adventure.session.status === 'ENDED' ? ' is-ended' : ''}`}>
              {adventure.session.status === 'ENDED' ? 'ENCERRADA' : 'EM ANDAMENTO'}
            </span>
          </div>

          <div className="message-list" aria-live="polite">
            {adventure.messages.map((message) => (
              <article
                className={`story-message${message.role === 'PLAYER' ? ' is-player' : ''}`}
                key={message.id}
              >
                <span className="message-avatar" aria-hidden="true">
                  {message.role === 'PLAYER'
                    ? (adventure.combatants.find(
                        (combatant) => combatant.id === message.actorCombatantId,
                      )?.name ?? '♙').slice(0, 1).toLocaleUpperCase()
                    : '✦'}
                </span>
                <div className="message-content">
                  <span className="message-speaker">
                    {message.role === 'PLAYER'
                      ? adventure.combatants.find(
                          (combatant) => combatant.id === message.actorCombatantId,
                        )?.name ?? 'Jogador'
                      : 'Mestre'}
                  </span>
                  <p>{message.content}</p>
                  {message.mechanics.map((mechanic, index) => (
                    <MechanicCard
                      key={`${message.id}-mechanic-${index}`}
                      mechanic={mechanic}
                    />
                  ))}
                </div>
              </article>
            ))}
            {sending && (
              <div className="master-thinking" role="status">
                <span className="thinking-sparkle">✦</span>
                O mestre observa o que acontece…
              </div>
            )}
            <div ref={historyEnd} />
          </div>

          {adventure.session.status === 'ACTIVE' && selectableCharacters.length > 0 ? (
            <form className="action-composer" onSubmit={(event) => void sendAction(event)}>
              <fieldset className="action-character-picker">
                <legend>Fichas que participam desta ação</legend>
                <div>
                {selectableCharacters.map((character) => (
                  <label key={character.id}>
                    <input
                      type="checkbox"
                      checked={selectedCharacterIds.includes(character.id)}
                      disabled={
                        sending ||
                        (combat?.status === 'ACTIVE' && character.id !== combat.activeCombatantId)
                      }
                      onChange={(event) => {
                        setSelectedCharacterIds((current) =>
                          event.target.checked
                            ? [...current, character.id]
                            : current.filter((id) => id !== character.id),
                        );
                      }}
                    />
                    <span>
                      <strong>{character.name}</strong>
                      <small>HP {character.currentHp}/{character.maxHp}</small>
                    </span>
                  </label>
                ))}
                </div>
              </fieldset>
              <label htmlFor="player-action">O que você faz?</label>
              <textarea
                id="player-action"
                rows={3}
                maxLength={2000}
                value={action}
                onChange={(event) => setAction(event.target.value)}
                placeholder="Descreva livremente sua ação…"
                disabled={sending}
              />
              <div className="composer-footer">
                <span>A história responde às suas escolhas.</span>
                <button
                  className="adventure-primary"
                  type="submit"
                  disabled={sending || action.trim().length === 0 || selectedCharacterIds.length === 0}
                >
                  {sending ? 'Aguarde…' : 'Enviar ação'}
                  <span aria-hidden="true">→</span>
                </button>
              </div>
            </form>
          ) : adventure.session.status === 'ACTIVE' ? (
            <div className="adventure-ended">
              <strong>{loadingMembers ? 'Carregando suas fichas…' : 'Nenhuma ficha sob seu controle.'}</strong>
              <p>
                {isLeader
                  ? 'Adicione uma ficha à campanha para continuar.'
                  : 'Aguarde o líder concluir a distribuição das fichas.'}
              </p>
            </div>
          ) : (
            <div className="adventure-ended">
              <strong>Esta jornada chegou ao fim.</strong>
              <p>Seu diário continua disponível para consulta.</p>
            </div>
          )}
        </section>

        <aside className="game-sidebar">
          {panel && (
            <section className="game-detail-card" aria-label={panel === 'sheet' ? 'Ficha do personagem' : 'Inventário'}>
              <div className="sidebar-card-heading">
                <h2>{panel === 'sheet' ? 'Ficha do herói' : 'Inventário'}</h2>
                <button type="button" onClick={() => setPanel(undefined)} aria-label="Fechar painel">
                  ×
                </button>
              </div>
              {panel === 'sheet' ? (
                <>
                  <div className="survival-indicators">
                    <SurvivalPie label="Fome" value={activeCharacter.hunger ?? 100} rules={adventure.survivalRules} />
                    <SurvivalPie label="Sede" value={activeCharacter.thirst ?? 100} rules={adventure.survivalRules} />
                  </div>
                  <p className="adventure-clock">Relógio da aventura: {adventure.clock.gameMinutes} minutos</p>
                  <div className="progression-summary" role="group" aria-label="Progressão do personagem">
                    <strong>Nível {activeCharacter.level}</strong>
                    <span>EXP acumulada: {activeCharacter.experience ?? 0}</span>
                    <small>
                      Próximo nível: {
                        activeCharacter.level >= 30
                          ? 'nível máximo'
                          : adventure.progressionRules.experienceThresholds[activeCharacter.level] ?? 'indefinido'
                      }
                    </small>
                    <span>
                      Pontos disponíveis: {activeCharacter.advancementPoints ??
                        ((activeCharacter.attributePoints ?? 0) + (activeCharacter.skillPoints ?? 0))}
                    </span>
                  </div>
                  <div className="sheet-block">
                    <h3>Atributos</h3>
                    {adventure.rules.attributes.map((attribute) => {
                      const value = activeCharacter.attributes[attribute.code] ?? 0;
                      const limit = attributeLimitForLevel(activeCharacter.level, adventure.progressionRules);
                      const canImprove = activeCharacter.kind === 'PLAYER' &&
                        adventure.progressionRules.enabled &&
                        canControlActiveCharacter;
                      return (
                        <p className="attribute-progression-row" key={attribute.code}>
                          <span>{attribute.name}</span>
                          <strong>{value}{canImprove ? <small> / {limit}</small> : null}</strong>
                          {canImprove && (
                            <button
                              type="button"
                              aria-label={`Aprimorar ${attribute.name} por 1 ponto`}
                              title={`Limite no nível ${activeCharacter.level}: ${limit}`}
                              disabled={
                                improvingAttribute !== undefined ||
                                (activeCharacter.advancementPoints ??
                                  ((activeCharacter.attributePoints ?? 0) + (activeCharacter.skillPoints ?? 0))) < 1 ||
                                value >= limit
                              }
                              onClick={() => void improveAttribute(attribute.code)}
                            >
                              +1
                            </button>
                          )}
                        </p>
                      );
                    })}
                  </div>
                  <div className="sheet-block">
                    <h3>Habilidades</h3>
                    {adventure.rules.skills.map((skill) => {
                      const cost = skillPurchaseCostForLevel(activeCharacter.level, adventure.progressionRules);
                      return (
                        <p key={skill.code}>
                          <span>{skill.name}</span>
                          <strong>{activeCharacter.skills[skill.code] ?? 0}</strong>
                          {canControlActiveCharacter && activeCharacter.kind === 'PLAYER' && (
                            <button
                              type="button"
                              disabled={improvingSkill !== undefined ||
                                (activeCharacter.advancementPoints ??
                                  ((activeCharacter.attributePoints ?? 0) + (activeCharacter.skillPoints ?? 0))) < cost}
                              onClick={() => void improveSkill(skill.code)}
                              aria-label={`Aumentar perícia ${skill.name} por ${cost} pontos`}
                              title={`Custo: ${cost} pontos`}
                            >
                              +1
                            </button>
                          )}
                        </p>
                      );
                    })}
                  </div>
                </>
              ) : (
                <>
                  <p className="wallet-balance">
                    <span>Carteira em bronzes</span>
                    <strong>{formatBronzeDisplay(
                      adventure.wallets[activeCharacter.id]?.balanceBronze ?? '0',
                    )}</strong>
                  </p>
                  <details className="sheet-block">
                    <summary>Histórico da carteira</summary>
                    <ul className="inventory-list">
                      {(adventure.wallets[activeCharacter.id]?.movements ?? []).slice(0, 10).map((movement) => (
                        <li key={movement.id}>
                          <span>
                            {movement.kind === 'RECEIVE' ? 'Entrada' : movement.kind === 'SPEND' ? 'Saída' : 'Transferência'}
                            {' · '}{movement.source === 'PURCHASE' ? 'compra' : 'manual'}
                            <small>{movement.reason}</small>
                            <small>{new Date(movement.createdAt).toLocaleString('pt-BR')}</small>
                          </span>
                          <strong>{formatBronzeDisplay(movement.amountBronze)}</strong>
                        </li>
                      ))}
                      {(adventure.wallets[activeCharacter.id]?.movements.length ?? 0) === 0 && (
                        <li><span>Sem movimentações registradas.</span></li>
                      )}
                    </ul>
                  </details>
                  {isLeader && (
                    <form className="campaign-item-form" onSubmit={(event) => void saveManualWalletOperation(event)}>
                      <select
                        value={manualWalletKind}
                        disabled={Boolean(pendingManualWalletOperation) || savingWallet}
                        onChange={(event) => setManualWalletKind(
                          event.target.value === 'SPEND' ? 'SPEND' : 'RECEIVE',
                        )}
                        aria-label="Tipo de operação da carteira"
                      >
                        <option value="RECEIVE">Conceder</option>
                        <option value="SPEND">Retirar</option>
                      </select>
                      <input
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={manualWalletAmountBronze}
                        disabled={Boolean(pendingManualWalletOperation) || savingWallet}
                        onChange={(event) => setManualWalletAmountBronze(event.target.value)}
                        placeholder="Quantidade em bronzes"
                        required
                      />
                      <input
                        value={manualWalletReason}
                        disabled={Boolean(pendingManualWalletOperation) || savingWallet}
                        onChange={(event) => setManualWalletReason(event.target.value)}
                        placeholder="Motivo obrigatório"
                        maxLength={500}
                        required
                      />
                      <button className="adventure-secondary" type="submit" disabled={savingWallet}>
                        {savingWallet
                          ? 'Salvando…'
                          : pendingManualWalletOperation
                            ? 'Repetir mesma operação'
                            : 'Registrar operação'}
                      </button>
                    </form>
                  )}
                  {(() => {
                    const load = adventure.carryLoads[activeCharacter.id];
                    if (!load) return null;
                    return (
                      <p className="adventure-clock">
                        Carga: {load.weightGrams.toLocaleString('pt-BR')} g
                        {load.status === 'UNCONFIGURED'
                          ? ' · capacidade não configurada'
                          : load.status === 'WEIGHT_INCOMPLETE'
                            ? ' · peso incompleto; configure todos os itens'
                            : ` / ${load.capacityGrams?.toLocaleString('pt-BR')} g · ${load.status.replaceAll('_', ' ').toLowerCase()}`}
                      </p>
                    );
                  })()}
                  {activeInventory.length > 0 ? (
                    <ul className="inventory-list">
                      {activeInventory.map((item) => (
                        <li key={item.id}>
                          <span>
                            {item.name}
                            {item.state && item.state !== 'NORMAL' ? ` · ${item.state}` : ''}
                            {item.description ? <small>{item.description}</small> : null}
                            {item.weightGrams !== undefined &&
                              <small>{item.weightGrams.toLocaleString('pt-BR')} g cada</small>}
                          </span>
                          <strong>×{item.quantity}</strong>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="sidebar-empty">Sua mochila ainda está vazia.</p>}
                </>
              )}
            </section>
          )}

          <section className="game-detail-card party-card">
            <div className="sidebar-card-heading">
              <h2>Na aventura</h2>
            </div>
            {adventure.combatants.map((combatant) => (
              <div className="combatant-row" key={combatant.id}>
                <span className="combatant-icon" aria-hidden="true">
                  {combatant.kind === 'PLAYER' ? '♙' : combatant.kind === 'MONSTER' ? '♜' : '♟'}
                </span>
                <span>
                  <strong>{combatant.name}</strong>
                  <small>{combatant.kind === 'PLAYER' ? 'HERÓI' : combatant.kind}</small>
                </span>
                <span className="combatant-hp">{combatant.currentHp}/{combatant.maxHp}</span>
              </div>
            ))}
          </section>

          <section className="game-detail-card party-card" id="campaign-roster">
            <div className="sidebar-card-heading">
              <h2>Fichas da campanha</h2>
            </div>
            {roster?.characters.map(({ character, controller }) => {
              const controllerParticipant = participants.find(
                (participant) => participant.id === (
                  controller?.participantId ?? assignmentDraft[character.id]
                ),
              );
              const controllerUserId = controller?.userId ?? controllerParticipant?.userId;
              const controllerLabel = controllerUserId
                ? controllerUserId === currentUserId
                  ? 'Você'
                  : controllerParticipant
                    ? controllerUserId.slice(0, 8)
                    : `Participante removido · ${controllerUserId.slice(0, 8)}`
                : 'Sem atribuição';
              return (
                <div className="roster-character-entry" key={character.id}>
                  <div className="combatant-row roster-character">
                    <span className="combatant-icon" aria-hidden="true">♙</span>
                    <span>
                      <strong>{character.name}</strong>
                      <small>{controllerLabel === 'Sem atribuição' ? controllerLabel : `CONTROLADO POR ${controllerLabel}`}</small>
                    </span>
                    <span className="combatant-hp">{character.currentHp}/{character.maxHp}</span>
                    <button
                      className="roster-view-button"
                      type="button"
                      aria-expanded={expandedCharacterId === character.id}
                      onClick={() => setExpandedCharacterId(
                        expandedCharacterId === character.id ? undefined : character.id,
                      )}
                    >
                      {expandedCharacterId === character.id ? 'Fechar ficha' : 'Ver ficha'}
                    </button>
                    {!roster.finalizedAt && isLeader && (
                      <label className="roster-assignee">
                        Controlador de {character.name}
                        <select
                          aria-label={`Controlador de ${character.name}`}
                          value={assignmentDraft[character.id] ?? ''}
                          onChange={(event) => setAssignmentDraft((current) => ({
                            ...current,
                            [character.id]: event.target.value,
                          }))}
                        >
                          <option value="">Não atribuído</option>
                          {participants.map((participant) => (
                            <option key={participant.id} value={participant.id}>
                              {participant.userId === currentUserId
                                ? 'Você (líder)'
                                : `${participant.role === 'LEADER' ? 'Líder' : 'Jogador'} · ${participant.userId.slice(0, 8)}`}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>
                  {expandedCharacterId === character.id && (
                    <div className="roster-sheet-preview">
                      <p>
                        Nível {character.level} · Defesa {character.defense} · HP {character.currentHp}/{character.maxHp}
                      </p>
                      <div className="survival-indicators survival-indicators-small">
                        <SurvivalPie label="Fome" value={character.hunger ?? 100} rules={adventure.survivalRules} />
                        <SurvivalPie label="Sede" value={character.thirst ?? 100} rules={adventure.survivalRules} />
                      </div>
                      <div className="roster-stat-grid">
                        {adventure.rules.attributes.map((attribute) => (
                          <span key={attribute.code}>
                            {attribute.name}<strong>{character.attributes[attribute.code] ?? 0}</strong>
                          </span>
                        ))}
                      </div>
                      <div className="roster-stat-grid roster-skill-grid">
                        {adventure.rules.skills.map((skill) => (
                          <span key={skill.code}>
                            {skill.name}<strong>{character.skills[skill.code] ?? 0}</strong>
                          </span>
                        ))}
                      </div>
                      <p>
                        Inventário: {(adventure.combatantInventories[character.id] ?? [])
                          .map((item) => `${item.name} ×${item.quantity}`)
                          .join(', ') || 'vazio'}
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
            {!roster?.finalizedAt && (
              <>
                <p className="roster-help">
                  {isLeader
                    ? 'Distribua todas as fichas antes de confirmar. A confirmação é definitiva.'
                    : 'Você pode adicionar suas fichas antes da confirmação do líder.'}
                </p>
                {availableCharacters.length > 0 && (
                  <div className="roster-add-character">
                    <label className="adventure-field" htmlFor="character-to-attach">
                      Adicionar uma ficha sua
                      <select
                        id="character-to-attach"
                        value={characterToAttach}
                        onChange={(event) => setCharacterToAttach(event.target.value)}
                      >
                        {availableCharacters.map((character) => (
                          <option key={character.id} value={character.id}>{character.name}</option>
                        ))}
                      </select>
                    </label>
                    <button
                      className="adventure-link"
                      type="button"
                      onClick={() => void attachCharacter()}
                      disabled={!characterToAttach}
                    >
                      Adicionar ficha
                    </button>
                  </div>
                )}
                <button
                  className="adventure-secondary roster-create-character"
                  type="button"
                  onClick={onCreateCharacter}
                >
                  Criar uma nova ficha
                </button>
                {isLeader && (
                  <button
                    className="adventure-primary roster-confirm"
                    type="button"
                    onClick={() => void confirmRoster()}
                    disabled={savingRoster || (roster?.characters.length ?? 0) === 0}
                  >
                    {savingRoster ? 'Confirmando…' : 'Confirmar distribuição'}
                  </button>
                )}
              </>
            )}
            {roster?.finalizedAt && (
              <p className="roster-help">
                Distribuição confirmada em {new Date(roster.finalizedAt).toLocaleDateString()}.
                Fichas atribuídas a você podem ser selecionadas para agir.
              </p>
            )}
          </section>

          <section className="game-detail-card party-card">
            <div className="sidebar-card-heading">
              <h2>Participantes</h2>
              <button type="button" onClick={() => void loadCampaignMembers()} aria-label="Atualizar participantes">
                ↻
              </button>
            </div>
            {loadingMembers ? (
              <p className="sidebar-empty">Carregando participantes…</p>
            ) : participants.length === 0 ? (
              <p className="sidebar-empty">Não foi possível consultar os participantes.</p>
            ) : (
              <>
                {participants.map((participant) => (
                  <div className="combatant-row" key={participant.id}>
                    <span className="combatant-icon" aria-hidden="true">
                      {participant.role === 'LEADER' ? '♛' : '♙'}
                    </span>
                    <span>
                      <strong>{participant.userId === currentUserId ? 'Você' : participant.userId.slice(0, 8)}</strong>
                      <small>{participant.role === 'LEADER' ? 'LÍDER' : 'JOGADOR'}</small>
                    </span>
                    {participants.some((item) => item.userId === currentUserId && item.role === 'LEADER') &&
                      participant.role !== 'LEADER' && (
                        <button
                          className="member-remove-button"
                          type="button"
                          onClick={() => void removeParticipant(participant.id)}
                        >
                          Remover
                        </button>
                      )}
                  </div>
                ))}
                {isLeader && invites.filter((invite) => invite.status === 'PENDING').map((invite) => (
                  <div className="invite-row" key={invite.id}>
                    <span>Convite pendente · expira em {new Date(invite.expiresAt).toLocaleDateString()}</span>
                    <button type="button" onClick={() => void cancelInvite(invite.id)}>Cancelar</button>
                  </div>
                ))}
              </>
            )}
          </section>

          <section className="game-detail-card events-card">
            <div className="sidebar-card-heading">
              <h2>Crônica</h2>
            </div>
            {adventure.events.length > 0 ? (
              <ol className="event-list">
                {[...adventure.events].reverse().slice(0, 8).map((storyEvent) => (
                  <li key={storyEvent.id}>
                    <span>{storyEvent.title}</span>
                    <small>{storyEvent.description}</small>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="sidebar-empty">Os acontecimentos importantes aparecerão aqui.</p>
            )}
          </section>
        </aside>
      </div>
    </main>
  );
}

function MechanicCard({ mechanic }: { mechanic: AdventureMechanicDisplay }) {
  if (mechanic.type === 'CHECK') {
    return (
      <div className="mechanic-card">
        <span className="mechanic-kicker">TESTE · {mechanic.difficultyName}</span>
        <strong>{mechanic.skillName} + {mechanic.attributeName}</strong>
        <span className="mechanic-roll">
          d20 <b>{mechanic.dieResult}</b> {mechanic.modifier >= 0 ? '+' : '−'} {Math.abs(mechanic.modifier)}
          {' = '}<b>{mechanic.total}</b> / {mechanic.targetNumber}
        </span>
        <span className={`mechanic-outcome outcome-${mechanic.outcome.toLowerCase()}`}>
          {outcomeLabel(mechanic.outcome)}
        </span>
        <small>{mechanic.reason}</small>
      </div>
    );
  }

  if (mechanic.type === 'ATTACK') {
    return (
      <div className="mechanic-card">
        <span className="mechanic-kicker">COMBATE · {mechanic.weaponName}</span>
        <strong>{mechanic.attackerName} → {mechanic.targetName}</strong>
        <span className="mechanic-roll">
          d20 <b>{mechanic.dieResult}</b> + {mechanic.modifier}
          {' = '}<b>{mechanic.total}</b> / {mechanic.targetNumber}
        </span>
        <span className={`mechanic-outcome outcome-${mechanic.outcome.toLowerCase()}`}>
          {mechanic.hit
            ? `${outcomeLabel(mechanic.outcome)} · ${mechanic.damage} de dano`
            : 'Ataque não acertou'}
        </span>
        <small>
          {mechanic.targetName}: HP após o ataque {mechanic.targetHpAfter}
          {mechanic.damageDice.length > 0 ? ` · dados de dano ${mechanic.damageDice.join(', ')}` : ''}
        </small>
      </div>
    );
  }

  return (
    <div className="mechanic-card inventory-mechanic">
      <span className="mechanic-kicker">INVENTÁRIO</span>
      <strong>{mechanic.operation === 'ADD' ? 'Item recebido' : 'Item usado'} · {mechanic.name} ×{mechanic.quantity}</strong>
      <small>{mechanic.reason}</small>
    </div>
  );
}

function outcomeLabel(outcome: string): string {
  const labels: Record<string, string> = {
    CRITICAL_FAILURE: 'Falha crítica',
    FAILURE: 'Falha',
    SUCCESS: 'Sucesso',
    CRITICAL_SUCCESS: 'Sucesso crítico',
  };
  return labels[outcome] ?? outcome;
}

async function readResponse<T>(response: Response): Promise<T> {
  const body: unknown = await response.json();
  if (!response.ok) {
    const message =
      isRecord(body) && typeof body.error === 'string'
        ? body.error
        : 'A solicitação não pôde ser concluída.';
    throw new Error(message);
  }
  return body as T;
}

function parseSseEvents(chunk: string): RealtimeEvent[] {
  const events: RealtimeEvent[] = [];
  for (const line of chunk.split('\n')) {
    if (!line.startsWith('data: ')) continue;
    try {
      const event = JSON.parse(line.slice(6)) as RealtimeEvent;
      if (
        typeof event.id === 'string' &&
        typeof event.campaignId === 'string' &&
        typeof event.sequence === 'number' &&
        isRecord(event.payload)
      ) {
        events.push(event);
      }
    } catch {
      // A reconexão e o snapshot posterior restauram consistência.
    }
  }
  return events;
}

function isAdventureState(value: unknown): value is AdventureState {
  return (
    isRecord(value) &&
    isRecord(value.campaign) &&
    isRecord(value.session) &&
    Array.isArray(value.messages) &&
    Array.isArray(value.combatants)
  );
}

function isCombatState(value: unknown): value is CombatState {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.round === 'number' &&
    Array.isArray(value.combatants) &&
    Array.isArray(value.initiativeOrder)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
