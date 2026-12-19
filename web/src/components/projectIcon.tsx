import {
    Bird, BookOpen, Cat, Clapperboard, CodeXml, Cross, FileText, GitFork, GraduationCap,
    Layers, LayoutDashboard, MessageCircleQuestion, MessageSquare, Monitor, Music, Network, Power,
    Radio, ShoppingBag, UserRound, Wrench, createLucideIcon, type LucideIcon,
} from 'lucide-react'
import { basename } from '@/utils/path'

const MiniPc = createLucideIcon('MiniPc', [
    ['rect', { x: '2', y: '10', width: '20', height: '10', rx: '2.5', key: 'front' }],
    ['path', { d: 'M2.3 11.3 5.2 5.5Q6 4 7.5 4h9Q18 4 18.8 5.5l2.9 5.8', key: 'top' }],
    ['path', { d: 'M6 15h4', key: 'port' }],
    ['circle', { cx: '17', cy: '15', r: '0.6', key: 'power' }],
])

// Match the repository folder only. Display aliases and parent folders can refer to unrelated projects.
const folderIcons = new Map<string, LucideIcon>([
    ['health', Cross],
    ['canary-hub', Bird],
    ['desk', Monitor],
    ['suno', Music],
    ['ozon', ShoppingBag],
    ['code', CodeXml],
    ['workspace', Layers],
    ['homelab', MiniPc],
    ['rig', Wrench],
    ['ask', MessageCircleQuestion],
    ['panel', LayoutDashboard],
    ['widget', MessageSquare],
    ['websocket-panel', Network],
    ['websocket-widget', Radio],
    ['masik', Cat],
    ['windows-power', Power],
    ['anime', BookOpen],
    ['mcp-where-to-watch', Clapperboard],
    ['pedagogical-lab', GraduationCap],
    ['studrabot', FileText],
    ['pitbox', GitFork],
    ['warlikelaux', UserRound],
])

export function renderProjectIcon(path: string | null | undefined, avatarDataUrl: string | null | undefined, className: string) {
    if (avatarDataUrl) {
        return <img alt="" src={avatarDataUrl} draggable={false} className={`${className} rounded-full object-cover`} />
    }
    if (!path) return null
    const Icon = folderIcons.get(basename(path).toLowerCase())
    return Icon ? <Icon aria-hidden="true" className={className} strokeWidth={2.4}
        fill={Icon === Cross ? 'currentColor' : 'none'} /> : null
}
