import { describe, expect, it } from 'bun:test'
import { reactionTypeForKey, reactionTypeForEmoji } from './reactionMap'
import {
    buildHistoryParams,
    normalizeChatElement,
    normalizeMessageItem,
    sortMessagesAscending
} from './shapes'

const MY_GUID = 'aaaaaaaa-1111-2222-3333-444444444444'
const PEER_GUID = 'dddddddd-1111-2222-3333-444444444444'

function textMessage(input: {
    micros: string
    text: string
    fromGuid?: string
    seqNo?: number
    deleted?: boolean
    lastEdit?: number
}): Record<string, unknown> {
    return {
        ServerMessage: {
            ClientMessage: { Plain: { Text: { MessageText: input.text } } },
            ServerMessageInfo: {
                Timestamp: input.micros,
                SeqNo: input.seqNo ?? 1,
                From: { Guid: input.fromGuid ?? PEER_GUID, DisplayName: 'Sender' },
                ...(input.lastEdit !== undefined ? { LastEditTimestamp: input.lastEdit } : {}),
                ...(input.deleted === true ? { Deleted: true } : {})
            }
        }
    }
}

describe('yandex shapes: message item', () => {
    it('normalizes an incoming text message', () => {
        const shaped = normalizeMessageItem(
            textMessage({ micros: '1750000000000000', text: 'Привет', seqNo: 4 }),
            MY_GUID,
            'chat-1'
        )
        expect(shaped).toBeDefined()
        expect(shaped!.message).toEqual(expect.objectContaining({
            id: 'yandex:chat-1:1750000000000000',
            conversationId: 'yandex:chat-1',
            providerMessageId: '1750000000000000',
            direction: 'incoming',
            text: 'Привет',
            senderName: 'Sender',
            createdAt: 1750000000000,
            editedAt: null
        }))
        expect(shaped!.message.deliveryStatus).toBeUndefined()
        expect(shaped!.micros).toBe(1750000000000000n)
    })

    it('derives outgoing delivery status from the peer seen sequence', () => {
        const read = normalizeMessageItem(
            textMessage({ micros: '1750000000000001', text: 'ok', fromGuid: MY_GUID, seqNo: 3 }),
            MY_GUID,
            'chat-1',
            5
        )
        expect(read!.message.deliveryStatus).toBe('read')

        const sent = normalizeMessageItem(
            textMessage({ micros: '1750000000000002', text: 'ok', fromGuid: MY_GUID, seqNo: 9 }),
            MY_GUID,
            'chat-1',
            5
        )
        expect(sent!.message.deliveryStatus).toBe('sent')
    })

    it('carries LastEditTimestamp as editedAt in milliseconds', () => {
        const shaped = normalizeMessageItem(
            textMessage({ micros: '1750000000000003', text: 'edit', lastEdit: 1750000001000000 }),
            MY_GUID,
            'chat-1'
        )
        expect(shaped!.message.editedAt).toBe(1750000001000)
    })

    it('skips deleted, system, and content-less items', () => {
        expect(normalizeMessageItem(
            textMessage({ micros: '1', text: 'gone', deleted: true }), MY_GUID, 'chat-1'
        )).toBeUndefined()
        expect(normalizeMessageItem({
            ServerMessage: {
                ClientMessage: { SystemMessage: {} },
                ServerMessageInfo: { Timestamp: '1', SeqNo: 1, From: { Guid: PEER_GUID, DisplayName: 'S' } }
            }
        }, MY_GUID, 'chat-1')).toBeUndefined()
        expect(normalizeMessageItem({
            ServerMessage: {
                ClientMessage: { Plain: {} },
                ServerMessageInfo: { Timestamp: '1', SeqNo: 1, From: { Guid: PEER_GUID, DisplayName: 'S' } }
            }
        }, MY_GUID, 'chat-1')).toBeUndefined()
    })

    it('extracts image, voice, gallery, and poll media', () => {
        const image = normalizeMessageItem({
            ServerMessage: {
                ClientMessage: { Plain: { Image: { FileInfo: { Id2: 'bucket/uuid-1', Name: 'pic.jpg', Size: 123 } } } },
                ServerMessageInfo: { Timestamp: '10', SeqNo: 1, From: { Guid: PEER_GUID, DisplayName: 'S' } }
            }
        }, MY_GUID, 'chat-1')
        expect(image!.attachments).toEqual([{ kind: 'image', fileId: 'bucket/uuid-1', name: 'pic.jpg', size: 123 }])
        expect(image!.message.media).toEqual([
            expect.objectContaining({ kind: 'image', fileName: 'pic.jpg', size: 123 })
        ])

        const voice = normalizeMessageItem({
            ServerMessage: {
                ClientMessage: { Plain: { Voice: { FileInfo: { Id2: 'bucket/uuid-2' }, Text: 'расшифровка' } } },
                ServerMessageInfo: { Timestamp: '20', SeqNo: 2, From: { Guid: PEER_GUID, DisplayName: 'S' } }
            }
        }, MY_GUID, 'chat-1')
        expect(voice!.message.text).toBe('расшифровка')
        expect(voice!.message.media![0]).toEqual(expect.objectContaining({ kind: 'voice' }))

        const gallery = normalizeMessageItem({
            ServerMessage: {
                ClientMessage: {
                    Plain: {
                        Gallery: {
                            Text: 'caption',
                            Items: [
                                { Image: { FileInfo: { Id2: 'bucket/g1' } } },
                                { Image: { FileInfo: { Id2: 'bucket/g2' } } }
                            ]
                        }
                    }
                },
                ServerMessageInfo: { Timestamp: '30', SeqNo: 3, From: { Guid: PEER_GUID, DisplayName: 'S' } }
            }
        }, MY_GUID, 'chat-1')
        expect(gallery!.message.text).toBe('caption')
        expect(gallery!.attachments.map((ref) => ref.fileId)).toEqual(['bucket/g1', 'bucket/g2'])
        expect(gallery!.message.media).toHaveLength(2)

        const poll = normalizeMessageItem({
            ServerMessage: {
                ClientMessage: { Plain: { Poll: {} } },
                ServerMessageInfo: { Timestamp: '40', SeqNo: 4, From: { Guid: PEER_GUID, DisplayName: 'S' } }
            }
        }, MY_GUID, 'chat-1')
        expect(poll!.message.media![0]).toEqual(expect.objectContaining({ kind: 'poll' }))
    })

    it('extracts a sticker from the live Sticker.Id + Sticker.SetId shape', () => {
        const shaped = normalizeMessageItem({
            ServerMessage: {
                ClientMessage: { Plain: { Sticker: { Id: 'stickers/images/2509/28331.png', SetId: '2509' } } },
                ServerMessageInfo: { Timestamp: '60', SeqNo: 6, From: { Guid: PEER_GUID, DisplayName: 'S' } }
            }
        }, MY_GUID, 'chat-1')
        expect(shaped!.attachments).toEqual([
            { kind: 'sticker', fileId: 'stickers/images/2509/28331.png', name: '2509' }
        ])
        expect(shaped!.message.media).toEqual([
            expect.objectContaining({ kind: 'sticker' })
        ])
    })

    it('extracts a sticker from the live shape even when SetId is absent', () => {
        const shaped = normalizeMessageItem({
            ServerMessage: {
                ClientMessage: { Plain: { Sticker: { Id: 'stickers/images/2509/28332.png' } } },
                ServerMessageInfo: { Timestamp: '61', SeqNo: 7, From: { Guid: PEER_GUID, DisplayName: 'S' } }
            }
        }, MY_GUID, 'chat-1')
        expect(shaped!.attachments).toEqual([
            { kind: 'sticker', fileId: 'stickers/images/2509/28332.png' }
        ])
    })

    it('still accepts Sticker.FileInfo as a fallback shape', () => {
        const shaped = normalizeMessageItem({
            ServerMessage: {
                ClientMessage: { Plain: { Sticker: { FileInfo: { Id2: 'bucket/sticker-1', Name: 'kiss.webp', Size: 4096 } } } },
                ServerMessageInfo: { Timestamp: '62', SeqNo: 8, From: { Guid: PEER_GUID, DisplayName: 'S' } }
            }
        }, MY_GUID, 'chat-1')
        expect(shaped!.attachments).toEqual([{ kind: 'sticker', fileId: 'bucket/sticker-1', name: 'kiss.webp', size: 4096 }])
        expect(shaped!.message.media).toEqual([
            expect.objectContaining({ kind: 'sticker', fileName: 'kiss.webp', size: 4096 })
        ])
    })

    it('extracts a sticker nested as Sticker.Image.FileInfo', () => {
        const shaped = normalizeMessageItem({
            ServerMessage: {
                ClientMessage: { Plain: { Sticker: { Image: { FileInfo: { Id2: 'bucket/sticker-2' } } } } },
                ServerMessageInfo: { Timestamp: '63', SeqNo: 9, From: { Guid: PEER_GUID, DisplayName: 'S' } }
            }
        }, MY_GUID, 'chat-1')
        expect(shaped!.attachments).toEqual([{ kind: 'sticker', fileId: 'bucket/sticker-2' }])
        expect(shaped!.message.media![0]).toEqual(expect.objectContaining({ kind: 'sticker' }))
    })

    it('extracts a sticker nested as Sticker.File.FileInfo', () => {
        const shaped = normalizeMessageItem({
            ServerMessage: {
                ClientMessage: { Plain: { Sticker: { File: { FileInfo: { Id2: 'bucket/sticker-3' } } } } },
                ServerMessageInfo: { Timestamp: '64', SeqNo: 10, From: { Guid: PEER_GUID, DisplayName: 'S' } }
            }
        }, MY_GUID, 'chat-1')
        expect(shaped!.attachments).toEqual([{ kind: 'sticker', fileId: 'bucket/sticker-3' }])
        expect(shaped!.message.media![0]).toEqual(expect.objectContaining({ kind: 'sticker' }))
    })

    it('warns and surfaces no attachment when a Plain.Sticker has no Id and no FileInfo', () => {
        const originalWarn = console.warn
        const warns: string[] = []
        console.warn = (...args) => { warns.push(args.map(String).join(' ')) }
        try {
            const shaped = normalizeMessageItem({
                ServerMessage: {
                    /* Carry text so the message survives the empty-attachments drop and
                     * we can assert against it; the sticker itself contributes nothing. */
                    ClientMessage: { Plain: { Text: { MessageText: 'шлёт стикер, который мы пока не умеем парсить' }, Sticker: { StickerId: 's-42', PackId: 'p-7' } } },
                    ServerMessageInfo: { Timestamp: '65', SeqNo: 11, From: { Guid: PEER_GUID, DisplayName: 'S' } }
                }
            }, MY_GUID, 'chat-1')
            expect(shaped!.attachments).toEqual([])
            expect(shaped!.message.media ?? []).toEqual([])
            expect(shaped!.message.text).toContain('стикер')
            expect(warns.some((line) => line.includes('Plain.Sticker present') && line.includes('no Id/FileInfo found at known paths'))).toBe(true)
        } finally {
            console.warn = originalWarn
        }
    })

    it('maps aggregate reactions and marks my own as chosen from ServerMessage', () => {
        const shaped = normalizeMessageItem({
            ServerMessage: {
                ClientMessage: { Plain: { Text: { MessageText: 'with reactions' } } },
                ServerMessageInfo: { Timestamp: '50', SeqNo: 5, From: { Guid: PEER_GUID, DisplayName: 'S' } },
                Reactions: [{ Type: 128077, Count: 3 }],
                RecentUserReactions: [{ Type: 128077, UserInfo: { Guid: MY_GUID } }]
            }
        }, MY_GUID, 'chat-1')
        expect(shaped!.message.reactions).toEqual([
            { reaction: 'emoji:👍', emoji: '👍', count: 3, chosen: true }
        ])
        expect(shaped!.chosenReactionTypes).toEqual([128077])
    })

    it('maps heart reaction from ServerMessage on live Telemost payload', () => {
        const shaped = normalizeMessageItem({
            ServerMessage: {
                ClientMessage: { Plain: { Text: { MessageText: 'loved this' } } },
                ServerMessageInfo: { Timestamp: '55', SeqNo: 7, From: { Guid: PEER_GUID, DisplayName: 'S' } },
                Reactions: [{ Type: 100109, Count: 1 }],
                RecentUserReactions: [{ Type: 100109, UserInfo: { Guid: MY_GUID } }]
            }
        }, MY_GUID, 'chat-1')
        expect(shaped!.message.reactions).toEqual([
            { reaction: 'emoji:❤️', emoji: '❤️', count: 1, chosen: true }
        ])
        expect(shaped!.chosenReactionTypes).toEqual([100109])
    })

    it('accepts reactions on the wrapping element as a fallback', () => {
        const shaped = normalizeMessageItem({
            ServerMessage: {
                ClientMessage: { Plain: { Text: { MessageText: 'fallback reactions' } } },
                ServerMessageInfo: { Timestamp: '56', SeqNo: 8, From: { Guid: PEER_GUID, DisplayName: 'S' } }
            },
            Reactions: [{ Type: 100104, Count: 2 }],
            RecentUserReactions: [{ Type: 100104, UserInfo: { Guid: MY_GUID } }]
        }, MY_GUID, 'chat-1')
        expect(shaped!.message.reactions).toEqual([
            { reaction: 'emoji:🔥', emoji: '🔥', count: 2, chosen: true }
        ])
        expect(shaped!.chosenReactionTypes).toEqual([100104])
    })

    it('keys unknown reaction types as type:<n> so they round-trip', () => {
        const shaped = normalizeMessageItem({
            ServerMessage: {
                ClientMessage: { Plain: { Text: { MessageText: 'unknown reaction' } } },
                ServerMessageInfo: { Timestamp: '51', SeqNo: 6, From: { Guid: PEER_GUID, DisplayName: 'S' } },
                Reactions: [{ Type: 424242, Count: 1 }]
            }
        }, MY_GUID, 'chat-1')
        expect(shaped!.message.reactions).toEqual([
            { reaction: 'type:424242', emoji: null, count: 1, chosen: false }
        ])
    })
})

describe('yandex shapes: chat element', () => {
    it('counts unseen incoming messages without counting my own outgoing messages', () => {
        const shaped = normalizeChatElement({
            ChatId: `${MY_GUID}_${PEER_GUID}`,
            LastSeqNo: 8,
            LastSeenByMeSeqNo: 4,
            LastTsMcs: '1750000000000008',
            Messages: [
                textMessage({ micros: '1750000000000004', text: 'Already seen', fromGuid: MY_GUID, seqNo: 4 }),
                textMessage({ micros: '1750000000000005', text: 'Incoming', seqNo: 5 }),
                textMessage({ micros: '1750000000000006', text: 'My reply', fromGuid: MY_GUID, seqNo: 6 }),
                textMessage({ micros: '1750000000000007', text: 'Incoming again', seqNo: 7 }),
                textMessage({ micros: '1750000000000008', text: 'My second reply', fromGuid: MY_GUID, seqNo: 8 })
            ]
        }, MY_GUID)
        expect(shaped!.conversation.unreadCount).toBe(2)
    })

    it('normalizes a private chat with unread and preview', () => {
        const partnerGuid = 'bbbbbbbb-1111-2222-3333-444444444444'
        const shaped = normalizeChatElement({
            ChatId: `${MY_GUID}_${partnerGuid}`,
            PartnerInfo: { DisplayName: 'Алиса', PublicName: 'alice42' },
            PrivateChatInfo: {},
            LastSeqNo: 7,
            LastSeenByMeSeqNo: 4,
            LastTsMcs: '1750000000000000',
            Messages: [textMessage({ micros: '1750000000000000', text: 'Привет' })]
        }, MY_GUID)
        expect(shaped!.conversation).toEqual(expect.objectContaining({
            id: `yandex:${MY_GUID}_${partnerGuid}`,
            provider: 'yandex',
            remoteId: `${MY_GUID}_${partnerGuid}`,
            title: 'Алиса',
            username: 'alice42',
            kind: 'direct',
            unreadCount: 3,
            lastMessageAt: 1750000000000,
            lastMessagePreview: 'Привет',
            selected: false
        }))
    })

    it('recognizes the saved-messages self gate', () => {
        const shaped = normalizeChatElement({
            ChatId: `${MY_GUID}_${MY_GUID}`,
            LastSeqNo: 1,
            LastSeenByMeSeqNo: 1,
            LastTsMcs: '1750000000000000'
        }, MY_GUID)
        expect(shaped!.conversation.kind).toBe('saved')
        expect(shaped!.conversation.title).toBe('Избранное')
    })

    it('normalizes a group chat', () => {
        const shaped = normalizeChatElement({
            ChatId: 'c1',
            ChatInfo: { Name: 'Команда' },
            LastSeqNo: 0,
            LastSeenByMeSeqNo: 0,
            LastTsMcs: '1750000000000000'
        }, MY_GUID)
        expect(shaped!.conversation).toEqual(expect.objectContaining({ kind: 'group', title: 'Команда' }))
    })

    it('picks a PartnerInfo AvatarId onto the yapic host for direct chats', () => {
        const shaped = normalizeChatElement({
            ChatId: 'g1_g2',
            PartnerInfo: { DisplayName: 'Алиса', AvatarId: 'user_avatar/yapic/1/abc-123' },
            PrivateChatInfo: {},
            LastSeqNo: 1,
            LastSeenByMeSeqNo: 1,
            LastTsMcs: '1750000000000000'
        }, MY_GUID)
        expect(shaped!.conversation.avatarDataUrl)
            .toBe('https://avatars.mds.yandex.net/get-yapic/1/abc-123/islands-200')
    })

    it('routes an mssngr-namespaced AvatarId to the mssngr host', () => {
        const shaped = normalizeChatElement({
            ChatId: 'g1_g2',
            PartnerInfo: { DisplayName: 'Алиса', AvatarId: 'user_avatar/mssngr/1/abc-123' },
            PrivateChatInfo: {},
            LastSeqNo: 1,
            LastSeenByMeSeqNo: 1,
            LastTsMcs: '1750000000000000'
        }, MY_GUID)
        expect(shaped!.conversation.avatarDataUrl)
            .toBe('https://avatars.mds.yandex.net/get-mssngr/1/abc-123/islands-200')
    })

    it('uses ChatInfo.AvatarUrl as-is for group chats', () => {
        const shaped = normalizeChatElement({
            ChatId: '0/0/c1',
            ChatInfo: {
                Name: 'Команда',
                AvatarUrl: 'https://files.messenger.yandex.net/group/c1/avatar?size=SMALL48'
            },
            LastSeqNo: 1,
            LastSeenByMeSeqNo: 1,
            LastTsMcs: '1750000000000000'
        }, MY_GUID)
        expect(shaped!.conversation.avatarDataUrl)
            .toBe('https://files.messenger.yandex.net/group/c1/avatar?size=SMALL48')
    })

    it('leaves avatarDataUrl null when neither PartnerInfo nor ChatInfo carries one', () => {
        const shaped = normalizeChatElement({
            ChatId: 'g1_g2',
            PartnerInfo: { DisplayName: 'Алиса' },
            PrivateChatInfo: {},
            LastSeqNo: 1,
            LastSeenByMeSeqNo: 1,
            LastTsMcs: '1750000000000000'
        }, MY_GUID)
        expect(shaped!.conversation.avatarDataUrl).toBeNull()
    })

    it('rejects an element without a ChatId', () => {
        expect(normalizeChatElement({ LastSeqNo: 1 }, MY_GUID)).toBeUndefined()
    })
})

describe('yandex shapes: helpers', () => {
    it('sorts messages ascending by microsecond mark', () => {
        const later = normalizeMessageItem(textMessage({ micros: '200', text: 'later' }), MY_GUID, 'c')
        const earlier = normalizeMessageItem(textMessage({ micros: '100', text: 'earlier' }), MY_GUID, 'c')
        const sorted = sortMessagesAscending([later!, earlier!])
        expect(sorted.map((message) => message.message.text)).toEqual(['earlier', 'later'])
    })

    it('builds history params', () => {
        expect(buildHistoryParams({ limit: 50 })).toEqual({ Limit: 50 })
        expect(buildHistoryParams({ chatId: 'g1_g2', limit: 100 })).toEqual({ Limit: 100, ChatId: 'g1_g2' })
        expect(buildHistoryParams({ limit: 1, maxTimestamp: 1750000000000000n }))
            .toEqual({ Limit: 1, MaxTimestamp: 1750000000000000 })
        expect(buildHistoryParams({ limit: 1, withChatData: true }))
            .toEqual({ Limit: 1, ChatDataFilter: {} })
    })
})

describe('yandex reactions: emoji mapping', () => {
    it('prefers the extended set for aliased emoji', () => {
        expect(reactionTypeForEmoji('👍')).toBe(100102)
        expect(reactionTypeForEmoji('❤️')).toBe(100109)
    })

    it('resolves mapped and codepoint-fallback emoji', () => {
        expect(reactionTypeForEmoji('🥱')).toBe(129393)
        // A unicode emoji our table never saw gets its own codepoint as the wire type.
        const unicorn = '🦄'.codePointAt(0)!
        expect(reactionTypeForEmoji('🦄')).toBe(unicorn)
        expect(reactionTypeForEmoji('a')).toBeNull()
    })

    it('resolves the wire keys the web picker echoes back', () => {
        expect(reactionTypeForKey('emoji:👍')).toBe(100102)
        expect(reactionTypeForKey('emoji:🔥')).toBe(100104)
        // Unseen types round-trip through the `type:` key the connector emitted.
        expect(reactionTypeForKey('type:424242')).toBe(424242)
        expect(reactionTypeForKey('type:0')).toBeNull()
        expect(reactionTypeForKey('type:nan')).toBeNull()
        // Bare emoji from pre-prefix snapshots still resolve.
        expect(reactionTypeForKey('👍')).toBe(100102)
        expect(reactionTypeForKey('emoji:')).toBeNull()
        expect(reactionTypeForKey('a')).toBeNull()
    })
})

describe('yandex shapes: reply/forward snapshot (§11.2)', () => {
    function replyMessage(input: {
        micros: string
        text: string
        fromGuid?: string
        forwarded: Record<string, unknown> | unknown[] | undefined
    }): Record<string, unknown> {
        const element = textMessage({ micros: input.micros, text: input.text, fromGuid: input.fromGuid })
        if (input.forwarded !== undefined) {
            const serverMessage = element['ServerMessage'] as Record<string, unknown>
            serverMessage['ForwardedMessages'] = input.forwarded
        }
        return element
    }

    const forwardedText = {
        Payload: { Text: { MessageText: 'выпил мелатонин' }, ChatId: 'origin_chat', PayloadId: 'p-1' },
        ServerMessageInfo: {
            Timestamp: '1750000000000000',
            SeqNo: 9,
            From: { Guid: PEER_GUID, DisplayName: 'Женя' }
        }
    }

    it.each([PEER_GUID, MY_GUID])('preserves the reply snapshot from ServerMessage for sender %s', (fromGuid) => {
        const shaped = normalizeMessageItem(
            replyMessage({
                micros: '1750000001000000',
                text: 'принял',
                fromGuid,
                forwarded: [{ ...forwardedText, Type: 3 }]
            }),
            MY_GUID,
            'chat-1'
        )
        expect(shaped!.message.replyToProviderMessageId).toBe('1750000000000000')
        expect(shaped!.message.replyToSenderName).toBe('Женя')
        expect(shaped!.message.replyToText).toBe('выпил мелатонин')
    })

    it('attaches the reply id without text when the original has no text body', () => {
        const shaped = normalizeMessageItem(
            replyMessage({
                micros: '1750000001000000',
                text: 'фото получил',
                forwarded: [{
                    Payload: { Image: { FileInfo: { Id2: 'b/u', Name: 'p.png', Size: 1, Source: 1 } } },
                    ServerMessageInfo: { Timestamp: '1750000000000000', From: { Guid: PEER_GUID } }
                }]
            }),
            MY_GUID,
            'chat-1'
        )
        expect(shaped!.message.replyToProviderMessageId).toBe('1750000000000000')
        expect(shaped!.message.replyToText).toBeUndefined()
    })

    it('accepts a numeric Timestamp on the forwarded ServerMessageInfo', () => {
        const shaped = normalizeMessageItem(
            replyMessage({
                micros: '1750000001000000',
                text: 'ок',
                forwarded: [{
                    ...forwardedText,
                    ServerMessageInfo: { ...forwardedText.ServerMessageInfo, Timestamp: 1750000000000000 }
                }]
            }),
            MY_GUID,
            'chat-1'
        )
        expect(shaped!.message.replyToProviderMessageId).toBe('1750000000000000')
    })

    it('keeps messages without forwarded originals clean and ignores an unusable timestamp', () => {
        const clean = normalizeMessageItem(
            replyMessage({ micros: '1750000001000000', text: 'обычное', forwarded: undefined }),
            MY_GUID,
            'chat-1'
        )
        expect(clean!.message.replyToProviderMessageId).toBeUndefined()

        const broken = normalizeMessageItem(
            replyMessage({ micros: '1750000002000000', text: 'битый', forwarded: [{ Payload: {} }] }),
            MY_GUID,
            'chat-1'
        )
        expect(broken!.message.replyToProviderMessageId).toBeUndefined()
    })
})
