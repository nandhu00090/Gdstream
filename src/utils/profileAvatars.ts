import type { ImageSourcePropType } from 'react-native';

type Avatar = { id: string; label: string; accentColor: string; glowColor: string; source: ImageSourcePropType };
function portrait(id: string, label: string, accentColor: string, source: ImageSourcePropType): Avatar {
  return { id, label, accentColor, glowColor: accentColor + '32', source };
}

// Metro resolves bundled resources at build time, including offline on a first launch.
export const PROFILE_AVATARS = [
  portrait('avatar_01', 'Ruby Visor', '#F37892', require('../../assets/avatars/avatar_01.webp')),
  portrait('avatar_02', 'Frost Knight', '#BCDDF4', require('../../assets/avatars/avatar_02.webp')),
  portrait('avatar_03', 'Crimson Sentinel', '#EB6677', require('../../assets/avatars/avatar_03.webp')),
  portrait('avatar_04', 'Studio Headphones', '#E5B377', require('../../assets/avatars/avatar_04.webp')),
  portrait('avatar_05', 'Night Panda', '#D7DCE2', require('../../assets/avatars/avatar_05.webp')),
  portrait('avatar_06', 'Violet Pulse', '#BFA2F6', require('../../assets/avatars/avatar_06.webp')),
  portrait('avatar_07', 'Starlight', '#EAC495', require('../../assets/avatars/avatar_07.webp')),
  portrait('avatar_08', 'Rose Glow', '#ECA7B5', require('../../assets/avatars/avatar_08.webp')),
  portrait('avatar_09', 'Orbit Explorer', '#9BDACA', require('../../assets/avatars/avatar_09.webp')),
  portrait('avatar_10', 'Crowned Kitten', '#F5CC86', require('../../assets/avatars/avatar_10.webp')),
  portrait('avatar_11', 'Midnight Mask', '#CD9EAE', require('../../assets/avatars/avatar_11.webp')),
  portrait('avatar_12', 'Backstage', '#A4D5BF', require('../../assets/avatars/avatar_12.webp')),
  portrait('avatar_13', 'Golden Knight', '#DEC684', require('../../assets/avatars/avatar_13.webp')),
  portrait('avatar_14', 'Sky Rider', '#A2C8EC', require('../../assets/avatars/avatar_14.webp')),
  portrait('avatar_15', 'Silver Husky', '#C7D8E8', require('../../assets/avatars/avatar_15.webp')),
  portrait('avatar_16', 'Ruby Pilot', '#ECA5B4', require('../../assets/avatars/avatar_16.webp')),
  portrait('avatar_17', 'Camera Club', '#DFC7A1', require('../../assets/avatars/avatar_17.webp')),
  portrait('avatar_18', 'Violet Noir', '#B7ABE6', require('../../assets/avatars/avatar_18.webp')),
  portrait('avatar_19', 'Emerald Night', '#8EC9BF', require('../../assets/avatars/avatar_19.webp')),
  portrait('avatar_20', 'Red Panda', '#EBA988', require('../../assets/avatars/avatar_20.webp')),
];
export const profileAvatar = (id?: string) =>
  PROFILE_AVATARS.find(avatar => avatar.id === id) ?? PROFILE_AVATARS[0];
