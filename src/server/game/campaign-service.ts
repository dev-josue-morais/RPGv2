import { createHash, randomBytes } from 'node:crypto';
import {
  CampaignAccessError,
  type CampaignCharacterAssignmentInput,
  type CampaignCharacterView,
  type CampaignInviteView,
  type CampaignParticipantView,
  type CampaignRosterView,
  type GameRepository,
} from './repository.js';

const inviteLifetimeMs = 7 * 24 * 60 * 60 * 1000;

export class CampaignService {
  constructor(
    private readonly repository: GameRepository,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async listParticipants(
    campaignId: string,
    userId: string,
  ): Promise<CampaignParticipantView[]> {
    await this.requireMember(campaignId, userId);
    return this.repository.listCampaignParticipants(campaignId);
  }

  async createInvite(
    campaignId: string,
    userId: string,
  ): Promise<{ invite: CampaignInviteView; token: string }> {
    await this.requireLeader(campaignId, userId);
    const token = randomBytes(32).toString('base64url');
    const now = this.clock();
    const invite = await this.repository.createCampaignInvite(
      campaignId,
      userId,
      hashInviteToken(token),
      new Date(now.getTime() + inviteLifetimeMs),
      now,
    );
    return { invite, token };
  }

  async listInvites(campaignId: string, userId: string): Promise<CampaignInviteView[]> {
    await this.requireLeader(campaignId, userId);
    return this.repository.listCampaignInvites(campaignId, this.clock());
  }

  async cancelInvite(
    campaignId: string,
    inviteId: string,
    userId: string,
  ): Promise<CampaignInviteView> {
    await this.requireLeader(campaignId, userId);
    const state = await this.repository.cancelCampaignInvite(
      campaignId,
      inviteId,
      userId,
      this.clock(),
    );
    if (!state) {
      throw new CampaignAccessError('O convite não foi encontrado nesta campanha.', 404);
    }
    if (state !== 'CANCELLED' && state !== 'EXPIRED') {
      throw new CampaignAccessError('Somente convites pendentes podem ser cancelados.', 409);
    }
    const invites = await this.repository.listCampaignInvites(campaignId, this.clock());
    const invite = invites.find((item) => item.id === inviteId);
    if (!invite) {
      throw new CampaignAccessError('O convite não foi encontrado nesta campanha.', 404);
    }
    return invite;
  }

  async removeParticipant(
    campaignId: string,
    participantId: string,
    userId: string,
  ): Promise<CampaignParticipantView> {
    await this.requireLeader(campaignId, userId);
    const participant = await this.repository.removeCampaignParticipant(
      campaignId,
      participantId,
      userId,
      this.clock(),
    );
    if (!participant) {
      throw new CampaignAccessError('O participante não foi encontrado nesta campanha.', 404);
    }
    return participant;
  }

  async getRoster(campaignId: string, userId: string): Promise<CampaignRosterView> {
    await this.requireMember(campaignId, userId);
    const roster = await this.repository.getCampaignRoster(campaignId, userId);
    if (!roster) {
      throw new CampaignAccessError('A campanha não foi encontrada.', 404);
    }
    return roster;
  }

  async deleteCampaign(campaignId: string, userId: string): Promise<void> {
    await this.requireLeader(campaignId, userId);
    await this.repository.deleteCampaign(campaignId, userId);
  }

  async attachCharacter(
    campaignId: string,
    characterId: string,
    userId: string,
  ): Promise<CampaignCharacterView> {
    await this.requireMember(campaignId, userId);
    const character = await this.repository.attachCharacterToCampaign(
      campaignId,
      characterId,
      userId,
    );
    return { character };
  }

  async configureRoster(
    campaignId: string,
    userId: string,
    assignments: CampaignCharacterAssignmentInput[],
  ): Promise<CampaignRosterView> {
    await this.requireLeader(campaignId, userId);
    return this.repository.configureCampaignRoster(
      campaignId,
      userId,
      assignments,
      this.clock(),
    );
  }

  async acceptInvite(
    token: string,
    userId: string,
  ): Promise<{ campaignId: string; campaignName: string; participant: CampaignParticipantView }> {
    const normalizedToken = token.trim();
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(normalizedToken)) {
      throw new CampaignAccessError('O convite é inválido ou não existe.', 404);
    }

    const result = await this.repository.acceptCampaignInvite(
      hashInviteToken(normalizedToken),
      userId,
      this.clock(),
    );
    if (result.status === 'JOINED') {
      return result;
    }
    if (result.status === 'ALREADY_MEMBER') {
      throw new CampaignAccessError('Você já participa desta campanha.', 409);
    }
    if (result.status === 'EXPIRED') {
      throw new CampaignAccessError('Este convite expirou.', 410);
    }
    if (result.status === 'USED') {
      throw new CampaignAccessError('Este convite já foi utilizado.', 409);
    }
    if (result.status === 'CANCELLED') {
      throw new CampaignAccessError('Este convite foi cancelado.', 409);
    }
    throw new CampaignAccessError('O convite é inválido ou não existe.', 404);
  }

  private async requireMember(campaignId: string, userId: string): Promise<CampaignParticipantView> {
    const participant = await this.repository.getCampaignParticipant(campaignId, userId);
    if (!participant || participant.status !== 'ACTIVE') {
      throw new CampaignAccessError('Você não participa desta campanha.', 404);
    }
    return participant;
  }

  private async requireLeader(campaignId: string, userId: string): Promise<void> {
    const participant = await this.requireMember(campaignId, userId);
    if (participant.role !== 'LEADER') {
      throw new CampaignAccessError('Esta operação está disponível somente para o líder.', 403);
    }
  }
}

function hashInviteToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
