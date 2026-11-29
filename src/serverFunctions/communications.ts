import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";
import { VoiceLessonsService } from "@/server/features/voice/services/VoiceLessonsService";
import { VoiceGreetingService } from "@/server/features/voice/services/VoiceGreetingService";
import { CommunicationsService } from "@/server/features/communications/services/CommunicationsService";
import { requireAuthenticatedContext } from "@/serverFunctions/middleware";
import {
  createIntegrationSchema,
  deleteIntegrationSchema,
  revealIntegrationCredentialSchema,
  createVoiceAgentSchema,
  appendVoiceTranscriptSchema,
  createWebhookEndpointSchema,
  createWhatsappConnectionSchema,
  updateWhatsappConnectionSchema,
  createWhatsappAutomationSchema,
  createWhatsappCampaignSchema,
  createWhatsappOrderSchema,
  createWhatsappTemplateSchema,
  sendWhatsappMessageSchema,
  testWebhookEndpointSchema,
  testIntegrationSchema,
  updateIntegrationSchema,
  retryWebhookDeliverySchema,
  startVoiceConversationSchema,
  transcribeVoiceAudioSchema,
  endVoiceConversationSchema,
  launchWhatsappCampaignSchema,
  updateWhatsappConversationSchema,
  updateWhatsappContactProfileSchema,
  addWhatsappContactTagSchema,
  upsertWhatsappContactAttributeSchema,
  createWhatsappInternalNoteSchema,
  runIntegrationActionSchema,
} from "@/types/schemas/communications";

export const getWhatsappWorkspace = createServerFn({ method: "GET" })
  .middleware(requireAuthenticatedContext)
  .handler(({ context }) =>
    CommunicationsService.whatsappWorkspace(
      context.organizationId,
      context.userId,
    ),
  );

export const markWhatsappConversationRead = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(
    z.object({
      conversationId: z.string().min(1).max(100),
      inboundMessageId: z.string().min(1).max(100),
    }),
  )
  .handler(({ context, data }) =>
    CommunicationsService.markWhatsappConversationRead(
      context.organizationId,
      context.userId,
      data,
    ),
  );

export const getWhatsappOperations = createServerFn({ method: "GET" })
  .middleware(requireAuthenticatedContext)
  .handler(({ context }) =>
    CommunicationsService.whatsappOperations(
      context.organizationId,
      context.userId,
    ),
  );
export const updateWhatsappConnection = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(updateWhatsappConnectionSchema)
  .handler(({ context, data }) =>
    CommunicationsService.updateWhatsappConnection(
      context.organizationId,
      context.userId,
      data,
    ),
  );

export const createWhatsappConnection = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(createWhatsappConnectionSchema)
  .handler(({ context, data }) =>
    CommunicationsService.createWhatsappConnection(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const createWhatsappTemplate = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(createWhatsappTemplateSchema)
  .handler(({ context, data }) =>
    CommunicationsService.createWhatsappTemplate(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const createWhatsappCampaign = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(createWhatsappCampaignSchema)
  .handler(({ context, data }) =>
    CommunicationsService.createWhatsappCampaign(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const launchWhatsappCampaign = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(launchWhatsappCampaignSchema)
  .handler(({ context, data }) =>
    CommunicationsService.launchWhatsappCampaign(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const deleteWhatsappCampaign = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(launchWhatsappCampaignSchema)
  .handler(({ context, data }) =>
    CommunicationsService.deleteWhatsappCampaign(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const createWhatsappAutomation = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(createWhatsappAutomationSchema)
  .handler(({ context, data }) =>
    CommunicationsService.createWhatsappAutomation(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const createWhatsappOrder = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(createWhatsappOrderSchema)
  .handler(({ context, data }) =>
    CommunicationsService.createWhatsappOrder(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const sendWhatsappMessage = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(sendWhatsappMessageSchema)
  .handler(({ context, data }) =>
    CommunicationsService.sendWhatsappMessage(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const updateWhatsappConversation = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(updateWhatsappConversationSchema)
  .handler(({ context, data }) =>
    CommunicationsService.updateWhatsappConversation(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const updateWhatsappContactProfile = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(updateWhatsappContactProfileSchema)
  .handler(({ context, data }) =>
    CommunicationsService.updateWhatsappContactProfile(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const addWhatsappContactTag = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(addWhatsappContactTagSchema)
  .handler(({ context, data }) =>
    CommunicationsService.addWhatsappContactTag(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const upsertWhatsappContactAttribute = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(upsertWhatsappContactAttributeSchema)
  .handler(({ context, data }) =>
    CommunicationsService.upsertWhatsappContactAttribute(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const createWhatsappInternalNote = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(createWhatsappInternalNoteSchema)
  .handler(({ context, data }) =>
    CommunicationsService.createWhatsappInternalNote(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const getVoiceWorkspace = createServerFn({ method: "GET" })
  .middleware(requireAuthenticatedContext)
  .handler(({ context }) =>
    CommunicationsService.voiceWorkspace(
      context.organizationId,
      context.userId,
    ),
  );
export const createVoiceAgent = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(createVoiceAgentSchema)
  .handler(({ context, data }) =>
    CommunicationsService.createVoiceAgent(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const startVoiceConversation = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(startVoiceConversationSchema)
  .handler(({ context, data }) =>
    CommunicationsService.startVoiceConversation(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const appendVoiceTranscript = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(appendVoiceTranscriptSchema)
  .handler(({ context, data }) =>
    CommunicationsService.appendVoiceTranscript(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const endVoiceConversation = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(endVoiceConversationSchema)
  .handler(({ context, data }) =>
    CommunicationsService.endVoiceConversation(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const transcribeVoiceAudio = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(transcribeVoiceAudioSchema)
  .handler(({ context, data }) =>
    CommunicationsService.transcribeVoiceAudio(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const getIntegrationsWorkspace = createServerFn({ method: "GET" })
  .middleware(requireAuthenticatedContext)
  .handler(({ context }) =>
    CommunicationsService.integrationsWorkspace(
      context.organizationId,
      context.userId,
    ),
  );
export const createIntegration = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(createIntegrationSchema)
  .handler(({ context, data }) =>
    CommunicationsService.createIntegration(
      context.organizationId,
      context.userId,
      data,
    ),
  );

export const updateIntegration = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(updateIntegrationSchema)
  .handler(({ context, data }) =>
    CommunicationsService.updateIntegration(
      context.organizationId,
      context.userId,
      data,
    ),
  );

export const revealIntegrationCredential = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(revealIntegrationCredentialSchema)
  .handler(({ context, data }) =>
    CommunicationsService.revealIntegrationCredential(
      context.organizationId,
      context.userId,
      data,
    ),
  );

export const deleteIntegration = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(deleteIntegrationSchema)
  .handler(({ context, data }) =>
    CommunicationsService.deleteIntegration(
      context.organizationId,
      context.userId,
      data,
    ),
  );

export const testIntegration = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(testIntegrationSchema)
  .handler(({ context, data }) =>
    CommunicationsService.testIntegration(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const runIntegrationAction = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(runIntegrationActionSchema)
  .handler(({ context, data }) =>
    CommunicationsService.runIntegrationAction(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const createWebhookEndpoint = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(createWebhookEndpointSchema)
  .handler(({ context, data }) =>
    CommunicationsService.createWebhookEndpoint(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const testWebhookEndpoint = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(testWebhookEndpointSchema)
  .handler(({ context, data }) =>
    CommunicationsService.testWebhookEndpoint(
      context.organizationId,
      context.userId,
      data,
    ),
  );
export const retryWebhookDelivery = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(retryWebhookDeliverySchema)
  .handler(({ context, data }) =>
    CommunicationsService.retryWebhookDelivery(
      context.organizationId,
      context.userId,
      data,
    ),
  );
/** The spoken greeting the voice plays the moment it is opened. */
export const getVoiceGreeting = createServerFn({ method: "GET" })
  .middleware(requireAuthenticatedContext)
  .handler(({ context }) =>
    VoiceGreetingService.greeting(context.organizationId, context.userId),
  );

export const getVoiceName = createServerFn({ method: "GET" })
  .middleware(requireAuthenticatedContext)
  .handler(({ context }) =>
    VoiceGreetingService.getVoiceName(context.organizationId, context.userId),
  );

export const setVoiceName = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(z.object({ voiceName: z.string().max(60) }))
  .handler(({ context, data }) =>
    VoiceGreetingService.setVoiceName(
      context.organizationId,
      context.userId,
      data,
    ),
  );

export const listVoiceLessons = createServerFn({ method: "GET" })
  .middleware(requireAuthenticatedContext)
  .handler(({ context }) =>
    VoiceLessonsService.list(context.organizationId, context.userId),
  );

export const forgetVoiceLesson = createServerFn({ method: "POST" })
  .middleware(requireAuthenticatedContext)
  .validator(z.object({ lessonId: z.string().min(1) }))
  .handler(({ context, data }) =>
    VoiceLessonsService.forget(context.organizationId, context.userId, data),
  );
