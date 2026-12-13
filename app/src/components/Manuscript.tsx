import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { BooxPenView } from '../../modules/boox-device';
import type { ManuscriptProps } from './manuscript-types';

export default function Manuscript(props: ManuscriptProps) {
  if (!BooxPenView) return <View style={styles.missing}><Text>Install the Android build to use the BOOX pen.</Text></View>;
  return <BooxPenView style={styles.surface} scene={JSON.stringify(props.scene)} retryCount={props.retryCount}
    onStroke={e=>props.onStroke(e.nativeEvent)} onSelect={e=>props.onSelect(e.nativeEvent.areaId)}
    onPenActivity={e=>props.onActivity(e.nativeEvent.active)} onPenStatus={e=>props.onStatus(e.nativeEvent)} />;
}
const styles=StyleSheet.create({ surface:{flex:1},missing:{flex:1,alignItems:'center',justifyContent:'center',padding:24} });
