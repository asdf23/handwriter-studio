import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Modal, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import Manuscript from './src/components/Manuscript';
import { manuscriptLayout } from './src/core/geometry';
import { profiles } from './src/core/profiles';
import { addMissingBacktick, applyCapture, createProject, findSample, finishSample, moveManuscript, progress, resumableProject, retrySample } from './src/core/project';
import { clearVisibleCharacter, resetVisibleCharacter, visibleEditTargets } from './src/core/editing';
import { makeScene } from './src/core/scene';
import type { Capture, Project } from './src/core/types';
import { loadAndRecover, repository } from './src/storage/repository';
import { SaveQueue } from './src/storage/queue';
import { exportBlockReason, exportSavedAlphabet } from './src/core/export';
import { readExportSnapshot } from './src/storage/repository';
import { saveAlphabetFile } from './src/storage/export';
import appConfig from './app.json';

type Write = { project: Project; handledIds: string[]; selected: boolean };
const dateLabel=(date: string)=>new Date(date).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
const message=(error: unknown)=>error instanceof Error ? error.message : String(error);

function Button({children,onPress,disabled=false,primary=false,small=false,label}: {
  children: React.ReactNode;onPress:()=>void;disabled?:boolean;primary?:boolean;small?:boolean;label?:string;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{disabled}} disabled={disabled} onPress={onPress}
    style={({pressed})=>[s.button,primary&&s.primary,small&&s.small,disabled&&s.disabled,pressed&&!disabled&&s.pressed]}>
    <Text style={[s.buttonText,primary&&s.primaryText]}>{children}</Text>
  </Pressable>;
}

export default function App() { return <SafeAreaProvider><Handwriter/></SafeAreaProvider>; }

function Handwriter() {
  const [loading,setLoading]=useState(true),[loadError,setLoadError]=useState<string|null>(null);
  const [projects,setProjects]=useState<Project[]>([]),[project,setProject]=useState<Project|null>(null);
  const projectRef=useRef<Project|null>(null);
  const [screen,setScreen]=useState<'main'|'alphabet'>('main');
  const [writer,setWriter]=useState(''),[language,setLanguage]=useState<'en'|'ja'>('en');
  const [chosenId,setChosenId]=useState<string|null>(null),[picker,setPicker]=useState(false),[jump,setJump]=useState(false);
  const [menu,setMenu]=useState(false),[selection,setSelectionState]=useState<string|null>(null);
  const selectionRef=useRef<string|null>(null);
  function setSelection(value: string | null) {selectionRef.current=value;setSelectionState(value);}
  const [dimensions,setDimensions]=useState({width:800,height:600});
  const dimensionsRef=useRef(dimensions);
  function currentLayout(p: Project) {return manuscriptLayout(p,dimensionsRef.current.width,dimensionsRef.current.height);}
  const [saving,setSaving]=useState(false),[saveError,setSaveError]=useState<string|null>(null);
  const [exporting,setExporting]=useState(false),exportInFlight=useRef(false);
  const pendingCount=useRef(0),unhandled=useRef<string[]>([]);
  const [ack,setAck]=useState<string|null>(null),[penBusy,setPenBusy]=useState(false),physicalStroke=useRef(false);
  const [processedStrokeId,setProcessedStrokeId]=useState<string|null>(null);
  const [penStatus,setPenStatus]=useState({message:Platform.OS==='web'?'Browser preview · use a stylus to write':'Preparing pen…',isError:false});
  const [retryCount,setRetryCount]=useState(0);
  const [foreground,setForeground]=useState(AppState.currentState!=='background'&&AppState.currentState!=='inactive');
  const [notice,setNotice]=useState<string|null>(null);
  const [confirm,setConfirm]=useState<{text:string;action:()=>void}|null>(null);
  const queue=useRef(new SaveQueue<Write>(value=>repository.save(value.project,value.handledIds,value.selected)));

  function showProject(next: Project) {
    projectRef.current=next;setProject(next);
    setProjects(all=>all.some(p=>p.id===next.id)?all.map(p=>p.id===next.id?next:p):[...all,next]);
  }
  async function load() {
    setLoading(true);setLoadError(null);
    try {
      const library=await loadAndRecover(repository);
      setProjects(library.projects);setChosenId(library.selectedId??library.projects[0]?.id??null);
      const resume=resumableProject(library.projects,library.selectedId);
      if(resume) {showProject(resume);setChosenId(resume.id);setScreen('alphabet');}
      else setScreen('main');
    } catch(error) {setLoadError(message(error));}
    finally {setLoading(false);}
  }
  useEffect(()=>{void load();},[]);
  useEffect(()=>{
    const listener=AppState.addEventListener('change',state=>{
      setForeground(state==='active');
      if(state!=='active') {physicalStroke.current=false;setPenBusy(false);}
    });
    return ()=>listener.remove();
  },[]);

  async function commit(next: Project,handledIds: string[]=[],selected=false) {
    showProject(next);unhandled.current.push(...handledIds);pendingCount.current++;setSaving(true);
    try {
      await queue.current.save({project:next,handledIds,selected});
      unhandled.current=unhandled.current.filter(id=>!handledIds.includes(id));
      if(handledIds.length) setAck(handledIds.at(-1)!);
    } catch(error) {setSaveError(message(error));}
    finally {pendingCount.current--;setSaving(pendingCount.current>0);}
  }
  async function retrySave() {
    const latest=projectRef.current;if(!latest) return;
    setSaving(true);
    const ids=[...unhandled.current];
    try {
      await queue.current.retry({project:latest,handledIds:ids,selected:true});
      unhandled.current=unhandled.current.filter(id=>!ids.includes(id));if(ids.length) setAck(ids.at(-1)!);setSaveError(null);
    } catch(error) {setSaveError(message(error));}
    finally {setSaving(false);}
  }
  const controlsLocked=saving||!!saveError||penBusy||exporting;
  const exportReason=project?exportBlockReason(project,{saving,penBusy,saveFailed:!!saveError}):'Open an alphabet to export.';
  async function exportAlphabet() {
    const current=projectRef.current;
    if (!current || exportInFlight.current) return;
    exportInFlight.current=true;setExporting(true);
    try {
      const saved=await exportSavedAlphabet(current,{saving:pendingCount.current>0,penBusy:physicalStroke.current,saveFailed:!!saveError},appConfig.expo.version,
        {readSnapshot:readExportSnapshot,saveFile:saveAlphabetFile});
      if (saved) {setMenu(false);setNotice(Platform.OS==='web'?'Alphabet download started.':'Alphabet exported. Keep this file for the character modder.');}
    } catch(error) {setMenu(false);setNotice(message(error));}
    finally {exportInFlight.current=false;setExporting(false);}
  }
  function change(transform:(p:Project)=>Project, selectionAfter: string | null=null) {
    if(physicalStroke.current||pendingCount.current||saveError||exportInFlight.current) return;
    const current=projectRef.current;if(!current) return;
    try {const next=transform(current);if(next!==current) {
      setSelection(selectionAfter);
      void commit(next);
    }}
    catch(error) {setNotice(message(error));}
  }
  function capture(value: Capture) {
    const current=projectRef.current;if(!current||value.projectId!==current.id) return;
    // A contact in another area can be rejected while the previous sample stays
    // active/invalid. Follow the resulting ownership, never the attempted area.
    setSelection(null);
    setProcessedStrokeId(value.id);
    void commit(applyCapture(current,value),[value.id]);
  }
  const layout=useMemo(()=>project?manuscriptLayout(project,dimensions.width,dimensions.height):null,[project,dimensions]);
  const scene=useMemo(()=>project&&layout?{...makeScene(project,layout,!foreground||!!saveError||menu||jump||!!confirm||exporting,selection),acknowledgedStrokeId:ack,processedStrokeId}:null,
    [project,layout,foreground,saveError,menu,jump,confirm,exporting,selection,ack,processedStrokeId]);
  const selected=project?findSample(project,project.invalidSampleId??selection??project.activeSampleId):undefined;
  const reviewing=!!project&&!project.invalidSampleId&&!!selection&&selection!==project.activeSampleId;
  const active=project?findSample(project,project.activeSampleId):undefined;
  const expectedCount=active?.group.samples.find(sample=>sample.id===active.group.referenceId)?.strokes.length;
  const invalid=project?findSample(project,project.invalidSampleId):undefined;
  const stats=project?progress(project):null;
  const chosen=projects.find(p=>p.id===chosenId);
  const english=project?.profile.paper.arrangement==='row';
  const nextUnused=active?.group.samples.find(sample=>sample.state==='unused');
  const edits=project&&layout?visibleEditTargets(project,layout,selection):{clearSampleId:null,resetGroupId:null};

  function requestClear() {
    if(controlsLocked) return;
    const current=projectRef.current;if(!current) return;
    const id=visibleEditTargets(current,currentLayout(current),selectionRef.current).clearSampleId;
    const found=findSample(current,id);if(!found) return;
    const target={projectId:current.id,sampleId:found.sample.id};
    const action=()=>change(p=>clearVisibleCharacter(p,currentLayout(p),selectionRef.current,target),target.sampleId);
    if(found.sample.state==='accepted') {
      const reference=found.group.referenceId===found.sample.id;
      setConfirm({text:`Clear “${found.group.character}” · sample ${found.sample.index+1}? All strokes in this cell will be removed. The other four cells are kept.${reference?' A remaining saved example will become the reference, if available.':''}`,action});
    } else action();
  }

  function requestReset(groupId:string,character:string) {
    if(controlsLocked) return;
    const current=projectRef.current;
    if(!current || visibleEditTargets(current,currentLayout(current),selectionRef.current).resetGroupId!==groupId) return;
    const target={projectId:current.id,groupId};
    setConfirm({text:`Reset the entire ${current.profile.paper.arrangement==='row'?'row':'column'} for “${character}”? This clears all five samples and its reference. Other characters are kept.`,
      action:()=>change(p=>resetVisibleCharacter(p,currentLayout(p),selectionRef.current,target))});
  }
  function page(direction:number) {
    if(!layout) return;
    change(p=>moveManuscript(p,Math.max(0,Math.min(layout.maxOffset,layout.offset+direction*Math.max(1,layout.visibleGroups-1)))));
    setSelection(null);
  }

  return <SafeAreaView style={s.safe} edges={['top','left','right','bottom']}>
    <StatusBar barStyle="dark-content" backgroundColor="#fff"/>
    <View style={s.header}>
      <View style={s.brand}><Text style={s.brandMark}>h.</Text><View><Text style={s.brandName}>handwriter</Text><Text style={s.eyebrow}>YOUR HAND. EVERY STROKE.</Text></View></View>
      {screen==='alphabet'&&project?<View style={s.headerRight}><Text style={s.headerMeta}>{project.writer} · {project.profile.name}</Text>
        <Button small onPress={()=>setMenu(true)} disabled={controlsLocked} label="Open alphabet menu">Menu ≡</Button></View>:<Text style={s.headerMeta}>ALPHABET COLLECTION</Text>}
    </View>
    {loading?<View style={s.center}><ActivityIndicator color="#111"/><Text style={s.body}>Opening your alphabets…</Text></View>:
      loadError?<View style={s.center}><Text style={s.heading}>Your saved work stays here.</Text><Text style={s.body}>{loadError}</Text><Button onPress={()=>void load()}>Retry loading</Button></View>:
      screen==='main'?<ScrollView contentContainerStyle={s.main} keyboardShouldPersistTaps="handled">
        <View style={s.intro}><Text style={s.kicker}>A LITTLE PATIENCE. A LOT OF YOU.</Text><Text style={s.hero}>{'An alphabet,\nwritten by you.'}</Text>
          <Text style={s.lead}>Collect five of each character, one pen stroke at a time. Pick up wherever you left off.</Text></View>
        <View style={s.form}><Text style={s.label}>Writer’s name</Text><TextInput accessibilityLabel="Writer’s name" style={s.input} value={writer} onChangeText={setWriter} placeholder="Your name, in your own script" placeholderTextColor="#777" autoCorrect={false}/>
          <Text style={s.label}>Language</Text><View style={s.languageRow}>{(['en','ja'] as const).map(id=><Pressable key={id} accessibilityRole="radio" accessibilityState={{checked:language===id}} onPress={()=>setLanguage(id)} style={[s.language,language===id&&s.languageSelected]}>
            <Text style={s.languageTitle}>{profiles[id].name} {language===id?'●':'○'}</Text><Text style={s.muted}>{id==='en'?'Letters, numbers & punctuation':'Hiragana, katakana & starter kanji'}</Text></Pressable>)}</View>
          <Button primary disabled={!writer.trim()||controlsLocked} onPress={()=>{
            try {const next=createProject(writer,language,projects);setSelection(null);setAck(null);setChosenId(next.id);setScreen('alphabet');void commit(next,[],true);}
            catch(error) {setNotice(message(error));}
          }}>Let’s start →</Button>
        </View>
        <View style={s.divider}/><Text style={s.sectionTitle}>Already started?</Text><Text style={s.body}>Your alphabets are saved on this device.</Text>
        {!projects.length?<View style={s.empty}><Text style={s.muted}>No alphabets yet. Your first one starts above.</Text></View>:<>
          <Pressable accessibilityRole="button" accessibilityLabel="Choose an existing alphabet" onPress={()=>setPicker(true)} style={s.projectSelect}>
            <View style={s.flex}><Text style={s.projectName}>{chosen?.writer??'Choose an alphabet'}</Text>{chosen&&<Text style={s.muted}>{chosen.profile.name} · {dateLabel(chosen.createdAt)} · {progress(chosen).accepted}/{progress(chosen).total} saved</Text>}</View><Text>⌄</Text>
          </Pressable>
          <Button disabled={!chosen||controlsLocked} onPress={()=>{if(chosen){showProject(chosen);setSelection(null);setAck(null);setScreen('alphabet');void commit(chosen,[],true);}}}>Open alphabet</Button>
        </>}
        <Text style={s.footnote}>Made for the BOOX pen. Original stroke order, direction, and pressure stay with your alphabet.</Text>
      </ScrollView>:project&&layout&&scene?<View style={s.workspace}>
        <View style={s.workspaceTop}><View style={s.flex}><Text style={s.kicker}>{stats?.complete?'COLLECTION COMPLETE':'YOUR ALPHABET, IN PROGRESS'}</Text>
          <Text style={s.workspaceTitle}>{stats?.complete?'Every character, collected.':'Make yourself at home on the page.'}</Text></View>
          <View><Text style={s.progressNumber}>{stats?.accepted}<Text style={s.progressTotal}> / {stats?.total}</Text></Text><Text style={s.muted}>samples saved</Text></View></View>
        <View style={s.progressTrack}><View style={[s.progressFill,{width:`${100*(stats?.accepted??0)/(stats?.total||1)}%`}]}/></View>
        {invalid?<View style={s.recovery} accessibilityLiveRegion="assertive"><View><Text style={s.recoveryTitle}>“{invalid.group.character}” · sample {invalid.sample.index+1} needs another try</Text>
          <Text style={s.body}>{invalid.sample.validation?.reason} Your other samples are kept.</Text></View>
          <View style={s.actions}><Button small primary disabled={controlsLocked} onPress={()=>change(retrySample)}>Try this character again</Button>
            <Button small disabled={controlsLocked||edits.resetGroupId!==invalid.group.id} onPress={()=>requestReset(invalid.group.id,invalid.group.character)}>{english?'Reset entire row':'Reset entire column'}</Button>
            <Button small disabled={controlsLocked} onPress={()=>{const i=project.groups.findIndex(g=>g.id===invalid.group.id);change(p=>moveManuscript(p,i));setSelection(invalid.sample.id);}}>Show sample</Button></View>
        </View>:<View style={s.instructions}><Text style={s.body} numberOfLines={2}>{active?`“${active.group.character}” · sample ${active.sample.index+1} · ${active.sample.strokes.length}${expectedCount?` / ${expectedCount}`:''} stroke${active.sample.strokes.length===1&&!expectedCount?'':'s'}. Lift your pen to add another stroke; finish when the character is done.`:'Start in any empty area. Write the same character five times, following your own stroke order.'}</Text></View>}
        <View style={s.paperContainer}>
          <View style={s.paper} onLayout={event=>{const {width,height}=event.nativeEvent.layout;dimensionsRef.current={width,height};setDimensions({width,height});}}>
            <Manuscript scene={scene} retryCount={retryCount} onStroke={capture} onActivity={value=>{physicalStroke.current=value;setPenBusy(value);}} onSelect={id=>{
              if(!physicalStroke.current) {
                setSelection(id);
              }
            }} onStatus={setPenStatus}/>
          </View>
          {english&&<View style={s.verticalArrows}><Button small label="Previous character rows" disabled={controlsLocked||layout.offset===0} onPress={()=>page(-1)}>↑</Button><View style={s.flex}/>
            <Button small label="Next character rows" disabled={controlsLocked||layout.offset>=layout.maxOffset} onPress={()=>page(1)}>↓</Button></View>}
        </View>
        {!english&&<View style={s.horizontalArrows}><Button small label="Next character columns" disabled={controlsLocked||layout.offset>=layout.maxOffset} onPress={()=>page(1)}>←</Button>
          <Text style={s.muted}>Columns continue from right to left</Text><Button small label="Previous character columns" disabled={controlsLocked||layout.offset===0} onPress={()=>page(-1)}>→</Button></View>}
        <View style={s.toolbar}><View style={s.flex}><Text style={s.selectionTitle}>{selected?`${reviewing?'Reviewing ':''}“${selected.group.character}” · sample ${selected.sample.index+1}${selected.group.referenceId===selected.sample.id?' · your reference':''}`:'Five samples. Your natural handwriting.'}</Text>
          <Text style={s.muted}>{selected?.sample.state==='accepted'?'Saved and locked. Clear character to rewrite this cell.':selected?.sample.state==='unused'?'An empty area. Pen down here begins this sample.':active?nextUnused?`Suggested next: sample ${nextUnused.index+1} of “${active.group.character}”.`:'All five areas have been started. Finish this sample when it is complete.':'Tap a sample to review it. Use the arrows to explore.'}</Text></View>
          <View style={s.actions}>
            <Button small disabled={controlsLocked||!edits.clearSampleId} onPress={requestClear}>Clear character</Button>
            <Button small disabled={controlsLocked||!edits.resetGroupId} onPress={()=>{if(selected)requestReset(selected.group.id,selected.group.character);}}>{english?'Reset entire row':'Reset entire column'}</Button>
            <Button small primary disabled={controlsLocked||!active?.sample.strokes.length||!!invalid} onPress={()=>change(finishSample)}>Finish sample</Button>
          </View></View>
        <View style={s.statusBar}><Text style={s.statusText}>{saving?'Saving…':saveError?'Save needs attention':penBusy?'Recording…':stats?.complete?'All samples accepted':'All committed strokes saved'} · {penStatus.message}</Text>
          <Button small disabled={controlsLocked} onPress={()=>setJump(true)} label="Jump to a character">{layout.offset+1}–{Math.min(project.groups.length,layout.offset+layout.visibleGroups)} / {project.groups.length} characters ⌄</Button>
        </View>
        {penStatus.isError&&<View style={s.error}><Text style={s.body}>{penStatus.message}</Text><Button small onPress={()=>setRetryCount(n=>n+1)}>Retry pen save</Button></View>}
      </View>:null}
    {saveError&&<View style={s.error} accessibilityLiveRegion="assertive"><View style={s.flex}><Text style={s.recoveryTitle}>Your latest changes have not been saved.</Text><Text style={s.body}>{saveError} Keep this session open.</Text></View><Button disabled={saving} onPress={()=>void retrySave()}>Retry save</Button></View>}

    <Modal visible={menu||picker||jump||!!confirm||!!notice} transparent animationType="none" onRequestClose={()=>{if(exportInFlight.current)return;setMenu(false);setPicker(false);setJump(false);setConfirm(null);setNotice(null);}}>
      <View style={s.modalBackdrop}><View style={s.modal}>
        {menu?<><Text style={s.sectionTitle}>Your alphabet</Text><Button disabled={exporting} onPress={()=>{setMenu(false);setScreen('main');}}>Main page</Button>
          <Button disabled={exporting||!!exportReason} onPress={()=>void exportAlphabet()}>{exporting?'Exporting…':'Export alphabet'}</Button>
          {project?.profile.id==='en'&&!project.profile.characters.includes('`')&&<>
            <Button disabled={controlsLocked||!!project.activeSampleId||!!project.invalidSampleId} onPress={()=>{change(addMissingBacktick);setMenu(false);}}>Add missing backtick</Button>
            <Text style={s.muted}>Adds five empty backtick samples at the end. Your existing handwriting is kept. Finish or correct the current sample first.</Text>
          </>}
          <Text style={s.muted}>{exportReason??'Save the completed alphabet for the character modder.'}</Text>
          <Button disabled onPress={()=>{}}>Generate font file · coming later</Button><Button disabled onPress={()=>{}}>Export plotting file · coming later</Button>
          <Text style={s.footnote}>Your draft stays open when you leave this page.</Text><Button disabled={exporting} onPress={()=>setMenu(false)}>Back to writing</Button></>:
          picker?<><Text style={s.sectionTitle}>Open an alphabet</Text><ScrollView style={s.pickerList}>{[...projects].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).map(p=><Pressable accessibilityRole="button" key={p.id} style={s.pickerItem} onPress={()=>{setChosenId(p.id);setPicker(false);}}>
            <Text style={s.projectName}>{p.writer} · {p.profile.name}</Text><Text style={s.muted}>{dateLabel(p.createdAt)} · {progress(p).accepted}/{progress(p).total} samples{progress(p).complete?' · complete':''}</Text>
          </Pressable>)}</ScrollView><Button onPress={()=>setPicker(false)}>Close</Button></>:
          jump&&project?<><Text style={s.sectionTitle}>Go to a character</Text><Text style={s.body}>Any character, any order.</Text><ScrollView style={s.pickerList}><View style={s.characterGrid}>{project.groups.map((g,i)=><Pressable accessibilityRole="button" accessibilityLabel={`Go to ${g.character}`} key={g.id} style={s.characterButton} onPress={()=>{setJump(false);change(p=>moveManuscript(p,i));setSelection(null);}}><Text style={s.characterText}>{g.character}</Text><Text style={s.muted}>{g.samples.filter(a=>a.state==='accepted').length}/5</Text></Pressable>)}</View></ScrollView><Button onPress={()=>setJump(false)}>Close</Button></>:
          confirm?<><Text style={s.sectionTitle}>Start fresh?</Text><Text style={s.body}>{confirm.text}</Text><Button primary onPress={()=>{const action=confirm.action;setConfirm(null);action();}}>Clear and continue</Button><Button onPress={()=>setConfirm(null)}>Keep my samples</Button></>:
          <><Text style={s.sectionTitle}>One more thing</Text><Text style={s.body}>{notice}</Text><Button onPress={()=>setNotice(null)}>Got it</Button></>}
      </View></View>
    </Modal>
  </SafeAreaView>;
}

const s=StyleSheet.create({
  safe:{flex:1,backgroundColor:'#fff'},flex:{flex:1},center:{flex:1,alignItems:'center',justifyContent:'center',padding:36,gap:18},
  header:{paddingHorizontal:28,paddingVertical:18,borderBottomWidth:1,borderColor:'#222',flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:12},
  brand:{flexDirection:'row',alignItems:'center',gap:12},brandMark:{fontSize:42,fontFamily:Platform.OS==='android'?'serif':'Georgia',lineHeight:46},brandName:{fontSize:22,fontWeight:'600',letterSpacing:-0.8},eyebrow:{fontSize:9,letterSpacing:1.6,marginTop:3},
  headerRight:{flexDirection:'row',alignItems:'center',gap:18},headerMeta:{fontSize:12,color:'#555',flexShrink:1},
  main:{paddingHorizontal:32,paddingVertical:40,width:'100%',maxWidth:760,alignSelf:'center'},intro:{gap:14,marginBottom:32},kicker:{fontSize:10,letterSpacing:1.8,fontWeight:'600'},hero:{fontSize:48,lineHeight:54,letterSpacing:-1.5,fontFamily:Platform.OS==='android'?'serif':'Georgia'},lead:{fontSize:17,lineHeight:26,maxWidth:500,color:'#444'},
  heading:{fontSize:24},body:{fontSize:14,lineHeight:21,color:'#333'},muted:{fontSize:12,lineHeight:18,color:'#555'},form:{gap:12},label:{fontSize:13,fontWeight:'600',marginTop:6},input:{borderWidth:1,borderColor:'#555',paddingHorizontal:16,paddingVertical:16,fontSize:17,borderRadius:3,backgroundColor:'#fff'},
  languageRow:{flexDirection:'row',flexWrap:'wrap',gap:12,marginBottom:10},language:{flex:1,minWidth:210,padding:16,borderWidth:1,borderColor:'#aaa',gap:5,borderRadius:3},languageSelected:{borderColor:'#111',borderWidth:2,padding:15},languageTitle:{fontSize:18,fontWeight:'500'},
  button:{paddingHorizontal:18,paddingVertical:13,minHeight:44,borderWidth:1,borderColor:'#222',borderRadius:3,alignItems:'center',justifyContent:'center',backgroundColor:'#fff'},primary:{backgroundColor:'#111'},small:{paddingHorizontal:12,paddingVertical:8,minHeight:40},buttonText:{fontSize:13,fontWeight:'600'},primaryText:{color:'#fff'},disabled:{opacity:0.35},pressed:{opacity:0.65},
  divider:{height:1,backgroundColor:'#aaa',marginVertical:32},sectionTitle:{fontSize:24,fontFamily:Platform.OS==='android'?'serif':'Georgia',marginBottom:4},empty:{paddingVertical:24,borderBottomWidth:1,borderColor:'#ccc'},projectSelect:{flexDirection:'row',alignItems:'center',borderWidth:1,borderColor:'#777',padding:16,gap:12,marginVertical:16},projectName:{fontSize:16,fontWeight:'600',marginBottom:5},footnote:{fontSize:11,lineHeight:18,color:'#555',marginTop:26},
  workspace:{flex:1,paddingHorizontal:24,paddingTop:20},workspaceTop:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',gap:16,paddingBottom:14},workspaceTitle:{fontSize:24,fontFamily:Platform.OS==='android'?'serif':'Georgia',marginTop:7},progressNumber:{fontSize:28,textAlign:'right'},progressTotal:{fontSize:17,color:'#666'},progressTrack:{height:3,backgroundColor:'#ddd'},progressFill:{height:3,backgroundColor:'#111'},instructions:{height:68,justifyContent:'center'},
  paperContainer:{flex:1,flexDirection:'row',borderTopWidth:1,borderBottomWidth:1,borderColor:'#bbb',minHeight:200},paper:{flex:1,overflow:'hidden'},verticalArrows:{width:44,paddingVertical:12,marginLeft:10},horizontalArrows:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',paddingTop:8,gap:10},
  toolbar:{flexDirection:'row',flexWrap:'wrap',alignItems:'center',gap:14,paddingVertical:14},selectionTitle:{fontSize:14,fontWeight:'600',marginBottom:4},actions:{flexDirection:'row',flexWrap:'wrap',gap:8},statusBar:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:12,paddingBottom:12},statusText:{fontSize:10,color:'#555',flex:1},
  recovery:{borderWidth:2,borderColor:'#111',padding:14,gap:10,marginVertical:12},recoveryTitle:{fontSize:15,fontWeight:'600',marginBottom:4},error:{padding:16,borderWidth:2,borderColor:'#111',backgroundColor:'#fff',flexDirection:'row',alignItems:'center',gap:14},
  modalBackdrop:{flex:1,backgroundColor:'rgba(0,0,0,0.35)',justifyContent:'center',alignItems:'center',padding:24},modal:{width:'100%',maxWidth:540,maxHeight:'85%',backgroundColor:'#fff',borderWidth:2,borderColor:'#111',padding:24,gap:14},pickerList:{maxHeight:420},pickerItem:{paddingVertical:16,borderBottomWidth:1,borderColor:'#bbb'},characterGrid:{flexDirection:'row',flexWrap:'wrap',gap:8},characterButton:{width:62,paddingVertical:10,alignItems:'center',borderWidth:1,borderColor:'#aaa'},characterText:{fontSize:23},
});
