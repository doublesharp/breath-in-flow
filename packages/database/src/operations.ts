import { prisma } from './client.js';
import type { ExerciseConfig, Prisma, Session, SessionSet, ExtendedHold } from '@prisma/client';

export type SessionWithSets = Prisma.SessionGetPayload<{
  include: { sets: { include: { extendedHolds: true } } };
}>;

export type SessionWithRelations = Prisma.SessionGetPayload<{
  include: { config: true; sets: { include: { extendedHolds: true } } };
}>;

// Practice Config Operations

export interface CreateConfigInput {
  name: string;
  inhaleTime?: number;
  inhaleHoldTime?: number;
  exhaleTime?: number;
  exhaleHoldTime?: number;
  repetitions?: number;
  extendedHoldEnabled?: boolean;
  extendedHoldType?: string;
  extendedHoldMode?: string;
  extendedHoldDuration?: number;
  secondExtendedHoldEnabled?: boolean;
  secondExtendedHoldType?: string;
  targetSets?: number;
  isDefault?: boolean;
}

export async function createConfig(input: CreateConfigInput): Promise<ExerciseConfig> {
  if (input.isDefault) {
    return prisma.$transaction(async (tx) => {
      await tx.exerciseConfig.updateMany({
        where: { isDefault: true },
        data: { isDefault: false },
      });
      return tx.exerciseConfig.create({
        data: input,
      });
    });
  }
  return prisma.exerciseConfig.create({
    data: input,
  });
}

export async function getConfig(id: string): Promise<ExerciseConfig | null> {
  return prisma.exerciseConfig.findUnique({
    where: { id },
  });
}

export async function getAllConfigs(): Promise<ExerciseConfig[]> {
  return prisma.exerciseConfig.findMany({
    orderBy: { createdAt: 'desc' },
  });
}

export async function updateConfig(
  id: string,
  input: Partial<CreateConfigInput>
): Promise<ExerciseConfig> {
  if (input.isDefault) {
    return prisma.$transaction(async (tx) => {
      await tx.exerciseConfig.updateMany({
        where: { isDefault: true, NOT: { id } },
        data: { isDefault: false },
      });
      return tx.exerciseConfig.update({
        where: { id },
        data: input,
      });
    });
  }
  return prisma.exerciseConfig.update({
    where: { id },
    data: input,
  });
}

export async function deleteConfig(id: string): Promise<void> {
  await prisma.exerciseConfig.delete({
    where: { id },
  });
}

export async function getDefaultConfig(): Promise<ExerciseConfig | null> {
  return prisma.exerciseConfig.findFirst({
    where: { isDefault: true },
  });
}

export async function setDefaultConfig(id: string): Promise<ExerciseConfig> {
  return updateConfig(id, { isDefault: true });
}

// Session Operations

export interface CreateSessionInput {
  configId?: string;
  configSnapshot: string; // JSON string
  targetSets?: number;
  notes?: string;
}

export async function createSession(input: CreateSessionInput): Promise<Session> {
  return prisma.session.create({
    data: {
      ...input,
      status: 'IN_PROGRESS',
      completedSets: 0,
    },
  });
}

const orderedSets = {
  include: { extendedHolds: true },
  orderBy: { setNumber: 'asc' },
} as const;

export async function getSession(id: string): Promise<SessionWithSets | null> {
  return prisma.session.findUnique({ where: { id }, include: { sets: orderedSets } });
}

function listSessions(take?: number): Promise<SessionWithRelations[]> {
  return prisma.session.findMany({
    take,
    orderBy: { startedAt: 'desc' },
    include: { config: true, sets: orderedSets },
  });
}

export async function getAllSessions(): Promise<SessionWithRelations[]> {
  return listSessions();
}

export async function getRecentSessions(limit: number = 10): Promise<SessionWithRelations[]> {
  return listSessions(limit);
}

export async function updateSession(
  id: string,
  data: Partial<{
    status: string;
    completedSets: number;
    completedAt: Date;
    notes: string;
  }>
): Promise<Session> {
  return prisma.session.update({
    where: { id },
    data,
  });
}

export async function completeSession(id: string): Promise<Session> {
  return updateSession(id, { status: 'COMPLETED', completedAt: new Date() });
}

export async function cancelSession(id: string): Promise<Session> {
  return updateSession(id, { status: 'CANCELLED', completedAt: new Date() });
}

export async function deleteSession(id: string): Promise<void> {
  await prisma.session.delete({
    where: { id },
  });
}

// Session Set Operations

export interface CreateSetInput {
  sessionId: string;
  setNumber: number;
  completedRepetitions?: number;
  notes?: string;
}

export async function createSet(input: CreateSetInput): Promise<SessionSet> {
  return prisma.sessionSet.create({
    data: input,
  });
}

export async function updateSet(
  id: string,
  data: Partial<{
    completedRepetitions: number;
    completedAt: Date;
    notes: string;
  }>
): Promise<SessionSet> {
  if (data.completedAt === undefined) {
    return prisma.sessionSet.update({ where: { id }, data });
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.sessionSet.update({ where: { id }, data });
    const completedSets = await tx.sessionSet.count({
      where: {
        sessionId: updated.sessionId,
        completedAt: { not: null },
      },
    });
    await tx.session.update({
      where: { id: updated.sessionId },
      data: { completedSets },
    });
    return updated;
  });
}

export async function completeSet(id: string, completedRepetitions: number): Promise<SessionSet> {
  return updateSet(id, { completedRepetitions, completedAt: new Date() });
}

// Extended Hold Operations

export interface CreateExtendedHoldInput {
  setId: string;
  holdNumber?: number;
  type: string;
  mode: string;
  targetDuration?: number;
  actualDuration: number;
}

export async function createExtendedHold(input: CreateExtendedHoldInput): Promise<ExtendedHold> {
  return prisma.extendedHold.create({
    data: input,
  });
}

// Statistics

export async function getSessionStats() {
  const sessions = await prisma.session.findMany({
    where: { status: 'COMPLETED' },
    include: {
      sets: {
        include: {
          extendedHolds: true,
        },
      },
    },
  });

  const totalSessions = sessions.length;
  const totalSets = sessions.reduce((acc, s) => acc + s.sets.length, 0);
  const allHolds = sessions.flatMap((s) => s.sets.flatMap((set) => set.extendedHolds));
  const avgHoldTime =
    allHolds.length > 0
      ? allHolds.reduce((acc, h) => acc + h.actualDuration, 0) / allHolds.length
      : 0;

  let maxHoldTime = 0;
  for (const hold of allHolds) {
    if (hold.actualDuration > maxHoldTime) maxHoldTime = hold.actualDuration;
  }

  return {
    totalSessions,
    totalSets,
    totalExtendedHolds: allHolds.length,
    avgHoldTime,
    maxHoldTime,
  };
}

export async function getConfigStats(configId: string) {
  const sessions = await prisma.session.findMany({
    where: {
      configId,
      status: 'COMPLETED',
    },
    include: {
      sets: true,
    },
  });

  return {
    totalSessions: sessions.length,
    totalSets: sessions.reduce((acc, s) => acc + s.sets.length, 0),
  };
}
