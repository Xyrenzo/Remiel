import React from 'react';
import { AbsoluteFill } from 'remotion';
import type { SceneProps } from '../Main';
import { C } from '../theme';
import { Caption, useSec } from '../ui';

export const S4: React.FC<SceneProps> = ({ s }) => {
  const t = useSec();
  return <AbsoluteFill style={{ background: C.night }}><Caption t={t} from={0} to={s.dur}>Сцена 4</Caption></AbsoluteFill>;
};
