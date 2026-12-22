  let laughContext,laughBuffer,laughSource,laughStart
  function prepareLaugh(){
    const Audio=window.AudioContext||window.webkitAudioContext
    if(!Audio)return
    if(!laughContext){
      laughContext=new Audio()
      fetch('./audio/chase-laugh.wav').then(response=>{
        if(!response.ok)throw Error('笑声加载失败 '+response.status)
        return response.arrayBuffer()
      }).then(bytes=>laughContext.decodeAudioData(bytes))
        .then(buffer=>{laughBuffer=buffer})
        .catch(error=>console.warn('抓捕音效不可用',error))
    }
    laughContext.resume()
  }
  function playBabyLaugh(lead=0){
    if(!laughBuffer){
      laughStart=performance.now()*.001+lead
      return
    }
    if(laughSource)stopLaugh()
    laughSource=laughContext.createBufferSource()
    laughSource.buffer=laughBuffer
    laughSource.connect(laughContext.destination)
    laughStart=laughContext.currentTime+lead
    laughSource.start(laughStart)
  }
  function laughTime(){
    return laughSource?laughContext.currentTime-laughStart:performance.now()*.001-laughStart
  }
  function stopLaugh(){
    if(laughSource){
      laughSource.stop()
      laughSource=null
    }
  }
