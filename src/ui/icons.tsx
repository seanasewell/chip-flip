// Every icon in the app comes from Lucide (lucide.dev), drawn in one color.
import {
  Share2,
  ArrowLeft,
  ArrowUpRight,
  Ban,
  Bell,
  BookOpen,
  Camera,
  Check,
  Eye,
  Flag,
  Hourglass,
  Image,
  LogOut,
  Menu,
  Music,
  RotateCcw,
  Save,
  Settings,
  Smile,
  Star,
  Trash2,
  Trophy,
  UserPlus,
  Volume2,
  VolumeX,
  Wrench,
  X,
  type LucideIcon,
} from 'lucide-react-native';

import { C } from './theme';

const ICONS = {
  menu: Menu,
  sound: Volume2,
  mute: VolumeX,
  arrow: ArrowUpRight,
  back: ArrowLeft,
  eye: Eye,
  floppy: Save,
  hourglass: Hourglass,
  smiley: Smile,
  settings: Settings,
  close: X,
  book: BookOpen,
  door: LogOut,
  flag: Flag,
  music: Music,
  check: Check,
  trophy: Trophy,
  wrench: Wrench,
  camera: Camera,
  image: Image,
  block: Ban,
  bell: Bell,
  star: Star,
  starFill: Star,
  trash: Trash2,
  addFriend: UserPlus,
  rematch: RotateCcw,
  share: Share2,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 22, color = C.ink, stroke = 2.2 }: { name: IconName; size?: number; color?: string; stroke?: number }) {
  const Glyph = ICONS[name];
  return <Glyph size={size} color={color} strokeWidth={stroke} fill={name === 'starFill' ? color : 'none'} />;
}
