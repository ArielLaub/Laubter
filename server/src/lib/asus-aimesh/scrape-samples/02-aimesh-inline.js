
var getUrlParameter = function getUrlParameter(param){
var url_parm = window.location.search.substring(1);
var parm_array = url_parm.split("&");
var key_value;
for(var i = 0; i < parm_array.length; i += 1){
key_value = parm_array[i].split("=");
if (key_value[0] == param) {
return typeof key_value[1] == "undefined" ? "" : decodeURIComponent(key_value[1]);
}
}
return "";
};
var theme = getUrlParameter("current_theme").toLocaleUpperCase();
if(theme == "WHITE"){
$('link').filter("[href='/aimesh/aimesh_topology.css']").after('<link rel="stylesheet" type="text/css" href="/aimesh/aimesh_topology_' + theme + '.css">');
}
function initial(){
show_menu();
$("#AiMesh_Topology").load("/aimesh/aimesh_topology.html", function(){
setTimeout(function(){
$('link').filter("[href='/aimesh/aimesh_topology.css']").after('<link rel="stylesheet" type="text/css" href="/aimesh/aimesh_system_settings.css">');
if(theme == "WHITE"){
$('link').filter("[href='/aimesh/aimesh_system_settings.css']").after('<link rel="stylesheet" type="text/css" href="/aimesh/aimesh_system_settings_' + theme + '.css">');
}
$("#AiMesh_System_Settings").load("/aimesh/aimesh_system_settings.html");
addNewScript("/general.js");
addNewScript("/popup.js");
addNewScript("/validator.js");
addNewScript("/disk_functions.js");
addNewScript("/form.js");
addNewScript("/switcherplugin/jquery.iphone-switch.js");
change_tab(1);
}, 100);
});
}
function change_tab(_index){
$(".aimesh_tab span").removeClass("clicked");
$(".aimesh_tab span").eq(_index - 1).addClass("clicked");
$(".aimesh_tab_content").hide();
$(".aimesh_tab_content.idx" + _index + "").css("display", "block");
}

/* ---- next ---- */

var diagnosticApi = {
"db_map": {
"backhaul": "STAINFO",
"fronthaul": "WIFISYS2",
"ethinfo": "ETHINFO",
"portinfo": "PORTINFO"
},
"get_DB": function(_node_mac, _mac, _item, _type, _is_bh, _callBack){
var url_cgi;
if(_node_mac == undefined || _node_mac == "" || _type == undefined || _type == "" || _callBack == undefined || _callBack == "")
return false;
if(_type == "fronthaul")
url_cgi = '/get_diag_wifi_traffic.cgi?node_mac=' + _node_mac + '&band_mac=' + _mac;
else if(_type == "ethinfo")
url_cgi = '/get_diag_eth_traffic.cgi?node_mac=' + _node_mac + '&is_bh=' + ((_is_bh == "BH")?'1':'0');
else if(_type == "backhaul")
url_cgi = '/get_diag_sta_traffic.cgi?node_mac=' + _node_mac + '&sta_mac=' + _mac;
$.ajax({
url: url_cgi,
dataType: 'json',
error: function(xhr) {
setTimeout("diagnosticApi.get_DB(" + _node_mac + ", " + _mac + ", " + _item + ", " + _type + ", " + _is_bh + ", " + _callBack + ");", 1000);
},
success: function(response){
_callBack(response, _item);
}
});
},
"get_backhaul_traffic": function(_node_mac, _sta_band, _sta_mac, _online, _dataArray){
var traffic = {
"phy":{"tx":0, "rx":0},
"data":{"tx":0, "rx":0, "avg_tx":0, "avg_rx":0}
};
if(_dataArray != undefined && Object.keys(_dataArray).length > 0 && _online == "1"){
traffic.data = _dataArray.data;
traffic.phy = _dataArray.phy;
}
return traffic;
},
"get_fronthaul_traffic": function(_node_mac, _band, _online, _dataArray){
var traffic = {
"data":{"tx":0, "rx":0, "avg_tx":0, "avg_rx":0}
};
if(_dataArray != undefined && Object.keys(_dataArray).length > 0 && _online == "1")
traffic.data = _dataArray.data;
return traffic;
},
"get_ethinfo_traffic": function(_node_mac, _type, _online, _dataArray, _sta_band){
var traffic = {
"data":{"tx":0, "rx":0, "avg_tx":0, "avg_rx":0}
};
if(_sta_band != undefined && _sta_band == "plc"){
traffic["phy"] = {"tx":0, "rx":0};
if(_dataArray.phy != undefined)
traffic.phy = _dataArray.phy;
}
if(_dataArray != undefined && Object.keys(_dataArray).length > 0 && _online == "1")
traffic.data = _dataArray.data;
return traffic;
},
"transform_unit": function(_rate){
result = {"rate":0, "unit":"Kbps"};
if(_rate > 1000){
result.rate = Math.ceil((_rate/1024)*100)/100;
result.unit = "Mbps";
}
else{
result.rate = Math.ceil(_rate*100)/100;
result.unit = "Kbps";
}
if(isNaN(result.rate))
result.rate = 0;
else if(result.rate < 0)
result.rate = 0;
return result;
},
"get_specific_count_data": function(_count, _array){
var time_data = [];
var result = [];
var length = _array.length - 1;
for(var i = length; i >= 0; i -= 1){
var last_time = time_data.slice(-1)[0];
if(last_time == undefined){
time_data.push(_array[i].time);
result.push(_array[i]);
}
else if(last_time == _array[i].time){
continue;
}
else{
time_data.push(_array[i].time);
result.push(_array[i]);
}
if(time_data.length == _count)
break;
}
return result;
},
"get_phy_rate" : function(_data_array){
var result = {
"phy":{"tx":0, "rx":0},
"data":{"tx":0, "rx":0, "avg_tx":0, "avg_rx":0}
};
var latest_time = 0;
var latest_tbyte = 0;
var latest_rbyte = 0;
_data_array.forEach(function(item, index, array){
if(index == 0){//latest data
latest_time = item.time;
result.phy.tx = item.sta_rx;
result.phy.rx = item.sta_tx;
latest_tbyte = result.data.tx = result.data.avg_tx = item.sta_rbyte;
latest_rbyte = result.data.rx = result.data.avg_rx = item.sta_tbyte;
}
else if(index == 1){//second latest data
var denominator = (parseInt(latest_time) - parseInt(item.time));
result.data.tx = result.data.avg_tx = Math.ceil(((parseFloat(latest_tbyte) - parseFloat(item.sta_rbyte))/denominator)*100)/100;
result.data.rx = result.data.avg_rx = Math.ceil(((parseFloat(latest_rbyte) - parseFloat(item.sta_tbyte))/denominator)*100)/100;
}
else if(array.length == (index + 1)){
var denominator = (parseInt(latest_time) - parseInt(item.time));
result.data.avg_tx = Math.ceil(((parseFloat(latest_tbyte) - parseFloat(item.sta_rbyte))/denominator)*100)/100;
result.data.avg_rx = Math.ceil(((parseFloat(latest_rbyte) - parseFloat(item.sta_tbyte))/denominator)*100)/100;
}
});
return result;
},
"get_data_rate" : function(_data_array, _sta_band){
var result = {
"data":{"tx":0, "rx":0, "avg_tx":0, "avg_rx":0}
};
if(_sta_band != undefined && _sta_band == "plc")
result["phy"] = {"tx":0, "rx":0};
var latest_time = 0;
var latest_tbyte = 0;
var latest_rbyte = 0;
_data_array.forEach(function(item, index, array){
if(index == 0){//latest data
latest_time = item.time;
latest_tbyte = result.data.tx = result.data.avg_tx = item.tx_byte;
latest_rbyte = result.data.rx = result.data.avg_rx = item.rx_byte;
if(_sta_band != undefined && _sta_band == "plc"){
result.phy.tx = item.tx_rate;
result.phy.rx = item.rx_rate;
}
}
else if(index == 1){//second latest data
var denominator = (parseInt(latest_time) - parseInt(item.time));
result.data.tx = result.data.avg_tx = Math.ceil(((parseFloat(latest_tbyte) - parseFloat(item.tx_byte))/denominator)*100)/100;
result.data.rx = result.data.avg_rx = Math.ceil(((parseFloat(latest_rbyte) - parseFloat(item.rx_byte))/denominator)*100)/100;
}
else if(array.length == (index + 1)){
var denominator = (parseInt(latest_time) - parseInt(item.time));
result.data.avg_tx = Math.ceil(((parseFloat(latest_tbyte) - parseFloat(item.tx_byte))/denominator)*100)/100;
result.data.avg_rx = Math.ceil(((parseFloat(latest_rbyte) - parseFloat(item.rx_byte))/denominator)*100)/100;
}
});
return result;
}
};
var faq_href1 = "https://nw-dlcdnet.asus.com/support/forward.html?model=&type=Faq&lang="+ui_lang+"&kw=&num=137";
var faq_href2 = "https://nw-dlcdnet.asus.com/support/forward.html?model=&type=Faq&lang="+ui_lang+"&kw=&num=138";
/* String replace &#39; with ' for dict */
function stringSafeGet(str){
return str.replace(new RegExp("&#39;", 'g'), "'");
}
var str_AiMesh_Topology_EnvirDet = stringSafeGet("Environment Detection");
var AiMesh_Topology_EnvirDet_Desc = stringSafeGet("Estimating the route connection…");
var str_AiMesh_Topology_OptimNode = stringSafeGet("Optimizing Node(s)");
var str_AiMesh_Topology_OptimAnt = stringSafeGet("Antenna Diversity Optimizing");
var str_AiMesh_Topology_AntDet = stringSafeGet("Antenna Detection");
var AiMesh_Topology_AntDet_Desc = stringSafeGet("Estimating antenna diversity…..");
var aimesh_data = {
cfg_clientlist : "", sta_binding_list_json : {}
}
var multi_model_icon_array = "";
$.getJSON("https://nw-dlcdnet.asus.com/plugin/js/extend_model_icon.json", {_: new Date().getTime()},
function(data){
multi_model_icon_array = data;
var specific_node_data = aimesh_data.cfg_clientlist.filter(function(item, index, _array){
return (item.mac == current_click_mac);
})[0];
if(specific_node_data != undefined){
set_change_model_icon(specific_node_data);
}
}
);
var aimesh_node_client_upload_icon = new Array();
function control_category_block(_category){
current_click_tab = _category;
$(".category_bg").removeClass("clicked");
$(".category_bg").find("." + _category + "").parent().addClass("clicked");
$(".category_block").hide();
$("#" + _category + "_block").show();
switch(_category){
case "client" :
display_client_block();
break;
case "network" :
display_network_block();
break;
case "manage" :
display_manage_block();
break;
}
}
function gen_custom_select(_location){
$(".custom_select .custom_select_selected").remove();
$(".custom_select .custom_select_items").remove();
$(".custom_select #sel_location").find("option").remove();
$(".location_info_bg .location_hint").hide();
for(var i = 0; i < aimesh_location_arr.length; i += 1) {
$("#sel_location").append($('<option>', {
value: aimesh_location_arr[i].value,
text: aimesh_location_arr[i].text,
}));
}
var location_text = "Home";
var location_active = "Home";
var specific_location = aimesh_location_arr.filter(function(item, index, _array){
return (item.value == _location);
})[0];
if(specific_location != undefined){
$("#sel_location").val(specific_location.value);
location_active = $("#sel_location").val().replace(/\s/g,'_');
location_text = specific_location.text;
}
else{
$("#sel_location").val("Custom");
location_active = "Custom";
location_text = _location;
}
var $inputObj = $(".primary_info_bg .custom_select #input_location");
$inputObj.off("blur keypress");
$inputObj.blur(function(e) {
e = e || event;
e.stopPropagation();
var validAiMeshLocation = function($obj) {
var valid_hint = "";
var node_location_text = $.trim($obj.val());
$obj.val(node_location_text);
var show_valid_hint = function(_hint){
$(".location_info_bg .location_hint").show();
$(".location_info_bg .location_hint").html(_hint);
};
if(node_location_text.length == 0){
show_valid_hint("Fields cannot be blank.");
return false;
}
var block_chars_array = ["\""];
var block_chars_hint = "";
for(var i = 0; i < block_chars_array.length; i++) {
if(node_location_text.indexOf(block_chars_array[i]) >= 0)
block_chars_hint = block_chars_array[i] + " are invalid characters.";
}
if(block_chars_hint != "") {
show_valid_hint(block_chars_hint);
return false;
}
if(utf8_ssid_support){
var len = validator.lengthInUtf8(node_location_text);
if(len > 32){
show_valid_hint("The field cannot be greater than 32 characters.");/* untranslated */
return false;
}
}
else if(!parent.validator.haveFullWidthChar($obj[0])) {
show_valid_hint("Invalid character!");
return false;
}
$(".location_info_bg .location_hint").hide();
$(".location_info_bg .location_hint").html("");
return true;
};
if(validAiMeshLocation($(this))) {
var isReNode = (current_click_mac != cap_mac) ? true : false;
if(isReNode){
var data = new Object();
data.cfg_alias = $(this).val();
manage_set_config(data, current_click_mac);
}
else
set_cap_alias($(this).val());
set_custom_select_value($(this).val());
}
});
$inputObj.keypress(function(e) {
if(e.keyCode == 13) {
e = e || event;
e.stopPropagation();
e.preventDefault();
$(this).blur();
}
});
$inputObj.val(location_text);
$inputObj.attr("title", location_text);
if(location_active == "Custom")
$inputObj.attr("disabled", false);
else
$inputObj.attr("disabled", true);
var $selected = $("<div>");
$selected.addClass("custom_select_selected location_dropdown_icon selected " + location_active + "");
$selected.appendTo($(".custom_select"));
$selected.click(
function(e){
closeAllPopup();
e = e || event;
e.stopPropagation();
$(this).siblings(".custom_select_items").toggleClass("custom_select_hide");
$(this).toggleClass("custom_select_arrow_active");
}
);
var $pure_text = $("<div>");//for Cap, display default location, can not change.
$pure_text.addClass("custom_pure_text location_dropdown_icon selected " + location_active + "");
$pure_text.appendTo($(".custom_select"));
var $selectListHide = $("<div>");
$selectListHide.addClass("custom_select_items custom_select_hide");
$selectListHide.appendTo($(".custom_select"));
aimesh_location_arr.forEach(function(item) {
var each_location = item;
var $selectItem = $("<div>");
var each_css = each_location.value.replace(/\s/g,'_');
$selectItem.addClass("location_dropdown_icon " + each_css + "");
$selectItem.attr("value", each_location.value);
$selectItem.attr("title", each_location.text);
if(_location == each_location.value)
$selectItem.addClass("custom_select_same_as_selected selected");
$selectItem.html(htmlEnDeCode.htmlEncode(each_location.text));
$selectItem.click(
function(){
if($(this).attr("value") != "Custom"){
$inputObj.attr("disabled", true);
set_custom_select_value($(this).attr("value"));
if(current_click_mac != ""){
var isReNode = (current_click_mac != cap_mac) ? true : false;
if(isReNode){
var data = new Object();
data.cfg_alias = $(this).attr("value");
manage_set_config(data, current_click_mac);
}
else
set_cap_alias($(this).attr("value"));
}
}
else{
$inputObj.attr("disabled", false);
$inputObj.focus();
$inputObj.select();
$inputObj.val("");
if(getBrowser_info().ie != undefined || getBrowser_info().ie != null){
setTimeout(function () {
$inputObj.focus();
$inputObj.select();
}, 10);
}
}
$selected.click();
}
);
$selectItem.appendTo($selectListHide);
});
}
function closeAllSelect(e) {
$(".primary_info_bg").find(".custom_select_selected").removeClass("custom_select_arrow_active");
$(".primary_info_bg").find(".custom_select_items").addClass("custom_select_hide");
}
function closeAllPopup(e) {
if($(e).length > 0){
if($(e.target).closest(".popup_hint_bg").length == 0){
$("#aimesh_hint_msg").hide();
clearTimeout(client_reconnect_timeout);
clearTimeout(client_bind_timeout);
}
}
else{
$("#aimesh_hint_msg").hide();
clearTimeout(client_reconnect_timeout);
clearTimeout(client_bind_timeout);
}
}
function set_custom_select_value(_location){
if($(".primary_info_bg .custom_select #input_location").is(":focus"))
return;
if(_location == "" || _location == undefined)
_location = "Home";
var location_text = "Home";
var location_active = "Home";
var specific_location = aimesh_location_arr.filter(function(item, index, _array){
return (item.value == _location);
})[0];
if(specific_location != undefined){
$(".primary_info_bg").find("#sel_location").val(specific_location.value);
location_active = $(".primary_info_bg").find("#sel_location").val().replace(/\s/g,'_');
location_text = specific_location.text;
}
else{
$(".primary_info_bg").find("#sel_location").val("Custom");
location_active = "Custom";
location_text = _location;
}
$(".primary_info_bg").find(".custom_select .custom_select_selected").removeClass().addClass("custom_select_selected location_dropdown_icon selected " + location_active + "");
$(".primary_info_bg").find(".custom_select .custom_pure_text").removeClass().addClass("custom_pure_text location_dropdown_icon selected " + location_active + "");
if(!$(".primary_info_bg").find(".custom_select_items").hasClass("custom_select_hide"))
$(".primary_info_bg").find(".custom_select .custom_select_selected").toggleClass("custom_select_arrow_active");
$(".primary_info_bg").find(".custom_select #input_location").attr("title", location_text);
$(".primary_info_bg").find(".custom_select #input_location").val(location_text);
$(".primary_info_bg").find(".custom_select .custom_select_items").children().removeClass("custom_select_same_as_selected selected");
if(location_active == "Custom"){
$(".primary_info_bg").find(".custom_select .custom_select_items").children("[value='Custom']").addClass("custom_select_same_as_selected selected");
$(".primary_info_bg").find(".custom_select #input_location").attr("disabled", false);
}
else{
$(".primary_info_bg").find(".custom_select .custom_select_items").children("[value='" + specific_location.value + "']").addClass("custom_select_same_as_selected selected");
$(".primary_info_bg").find(".custom_select #input_location").attr("disabled", true);
}
$(".primary_info_bg").find(".location_info_bg .location_hint").hide();
$(".primary_info_bg").find(".translucent_bg").removeClass().addClass("translucent_bg " + location_active + "");
}
var interval_client_update = false;
function display_client_block(){
client_set_tab(current_client_click_type);
}
function client_get_client_date(){
aimesh_data.cfg_clientlist = httpApi.hookGet("get_cfg_clientlist", true);
originData.fromNetworkmapd[0] = httpApi.hookGet("get_clientlist", true);
originData.nmpClient[0] = httpApi.hookGet("get_clientlist_from_json_database", true);
genClientList();
aimesh_data.sta_binding_list_json = gen_sta_binding_list_json();
}
function client_set_tab(_type){
current_client_click_type = _type;
$("#client_block").find(".client_tab_bg div").removeClass("clicked");
$("#client_block").find(".client_tab_bg div." + _type + "").addClass("clicked");
var node_client_list = ciient_get_specific_client_list(_type, current_click_mac);
var specific_node_data = aimesh_data.cfg_clientlist.filter(function(item, index, _array){
return (item.mac == current_click_mac);
})[0];
var $component = client_gen_client_component(node_client_list, specific_node_data);
$(".card_block_bg .client_list_bg").empty();
$(".card_block_bg .client_list_bg").append($component);
if(_type == "all")
online_client = $(".card_block_bg .client_list_bg .each_client_bg").length - node_client_list.offline;
else
online_client = $(".card_block_bg .client_list_bg .each_client_bg").length;
$(".card_block_bg .client_num_bg #client_num").html(online_client);
}
function ciient_get_specific_client_list(_type, _mac){
var specific_client_array = {"data":[], "online":0, "offline":0, "bind_notice":false};
var specific_client_array_temp = [];
var node_client_mac = "";
if(typeof clientList == "object"){
$.each(clientList, function(index, client_mac){
if(clientList[client_mac] != undefined){
if(clientList[client_mac].isOnline){
if(((_type == "all") ||
(_type == "wired" && clientList[client_mac].isWL == 0) ||
(_type == "wireless" && clientList[client_mac].isWL > 0)) &&
(clientList[client_mac].amesh_papMac == _mac)
){
specific_client_array_temp.push(clientList[client_mac]);
specific_client_array.online++;
if(clientList[client_mac].amesh_bind_mac != "" && clientList[client_mac].amesh_bind_mac != _mac)
specific_client_array.bind_notice = true;
}
}
}
});
}
var get_specific_client_and_sort = function(_array, _isWL){
var result = [];
result = _array.filter(function(item, index, _array){
return (item.isWL == _isWL);
});
if(result.length > 1){
result = result.sort(function (a, b) {
return (a["name"].toLowerCase() > b["name"].toLowerCase()) ? 1 : ((a["name"].toLowerCase() < b["name"].toLowerCase()) ? -1 : 0);
});
}
return result;
};
$.each(isWL_map, function( index, value ) {
var temp_array = get_specific_client_and_sort(specific_client_array_temp, index);
if(temp_array.length > 0){
$.each(temp_array, function( index, value ) {
specific_client_array.data.push(value);
});
}
});
if(_type == "all"){
var offline_client = originData.nmpClient[0];
if(Object.keys(offline_client).length > 0) {
for(var i=0; i<offline_client.maclist.length; i++){
var thisClient = offline_client[offline_client.maclist[i]];
if(clientList[thisClient.mac] != undefined && !(clientList[thisClient.mac].isOnline) && clientList[thisClient.mac].amesh_bind_mac != "" && clientList[thisClient.mac].amesh_bind_mac == _mac){
genClientList();
specific_client_array.data.push(clientList[thisClient.mac]);
specific_client_array.offline++;
}
}
}
if(aimesh_data.sta_binding_list_json[_mac] != undefined){
var client_bind_list = aimesh_data.sta_binding_list_json[_mac].client;
for(var client_mac in client_bind_list){
if(clientList[client_mac] == undefined){
clientList[client_mac] = new setClientAttr();
clientList[client_mac].amesh_bind_mac = _mac
clientList[client_mac].name = clientList[client_mac].mac = client_mac;
clientList[client_mac].from = "sta_binding_list";
specific_client_array.data.push(clientList[client_mac]);
specific_client_array.offline++;
}
else if(clientList[client_mac] != undefined && clientList[client_mac].from == "sta_binding_list" && clientList[client_mac].amesh_bind_mac == _mac){
specific_client_array.data.push(clientList[client_mac]);
specific_client_array.offline++;
}
}
}
}
return specific_client_array;
}
function client_gen_client_component(_dataArray, _node_info){
if(_dataArray.data.length == 0){
var $noClient = $("<div>");
$noClient.addClass("no_client_hint");
$noClient.html("No device connected");
return $noClient;
}
else {
var $clientListBg = $("<div>");
for(var i = 0; i < _dataArray.data.length; i += 1) {
var nodeClientObj = _dataArray.data[i];
if(nodeClientObj == undefined) //if client list no this mac.
continue;
var $eachClientContentBg = $("<div>");
var $eachClientBg = $("<div>");
$eachClientBg.addClass("each_client_bg");
$eachClientBg.appendTo($eachClientContentBg);
var $clientIconBg = $("<div>");
$clientIconBg.appendTo($eachClientBg);
$clientIconBg.addClass("client_icon_bg");
var userIconBase64 = "NoIcon";
var deviceTitle = (nodeClientObj.dpiDevice == "") ? nodeClientObj.vendor : nodeClientObj.dpiDevice;
if(usericon_support) {
if(aimesh_node_client_upload_icon[nodeClientObj.mac] == undefined) {
var clientMac = nodeClientObj.mac.replace(/\:/g, "");
userIconBase64 = getUploadIcon(clientMac);
aimesh_node_client_upload_icon[nodeClientObj.mac] = userIconBase64;
}
else
userIconBase64 = aimesh_node_client_upload_icon[nodeClientObj.mac];
}
if(userIconBase64 != "NoIcon") {
$clientIconBg.addClass("user_icon");
$clientIconBg.css("background-image", "url(" + userIconBase64 + ")");
}
else if(nodeClientObj.type != "0" || nodeClientObj.vendor == "") {
var icon_type = "type" + nodeClientObj.type;
$clientIconBg.addClass("default_icon " + icon_type + "");
if(nodeClientObj.type == "36"){
$flashObj = $("<div>");
$flashObj.addClass("flash");
$flashObj.appendTo($clientIconBg);
}
}
else if(nodeClientObj.vendor != "") {
var venderIconClassName = getVenderIconClassName(nodeClientObj.vendor.toLowerCase());
if(venderIconClassName != "" && !downsize_4m_support) {
$clientIconBg.addClass("vender_icon " + venderIconClassName + "");
}
else {
var icon_type = "type" + nodeClientObj.type;
$clientIconBg.addClass("default_icon " + icon_type + "");
}
}
var $clientContentBg = $("<div>");
$clientContentBg.appendTo($eachClientBg);
$clientContentBg.addClass("client_content_bg");
var $clientNameBg = $("<div>");
$clientNameBg.appendTo($clientContentBg);
$clientNameBg.addClass("client_content_name");
if(!nodeClientObj.isOnline)
$clientNameBg.addClass("offline");
var client_name = (nodeClientObj.nickName == "") ? nodeClientObj.name : nodeClientObj.nickName;
var $client_name = $("<div>");
$client_name.attr("title", client_name);
$client_name.addClass("client_name");
$client_name.html(client_name);
$client_name.appendTo($clientNameBg);
var $clientMACIPBg = $("<div>");
$clientMACIPBg.appendTo($clientContentBg);
$clientMACIPBg.addClass("client_content_mac_ip");
if(!nodeClientObj.isOnline)
$clientMACIPBg.addClass("offline");
var $clientConnect = $("<div>");
if(nodeClientObj.isOnline){
$clientConnect.addClass("client_connect_icon");
switch(nodeClientObj.isWL){
case 0:
$clientConnect.addClass("wired");
break;
case 1:
$clientConnect.addClass("wl_2g");
break;
case 2:
$clientConnect.addClass("wl_5g");
break;
case 3:
$clientConnect.addClass("wl_5g_2");
break;
case 4:
$clientConnect.addClass("wl_6g");
break;
}
$clientConnect.appendTo($clientMACIPBg);
}
var $clientMAC = $("<div>");
$clientMAC.appendTo($clientMACIPBg);
$clientMAC.html(nodeClientObj.mac);
var $clientIP = $("<div>");
$clientIP.appendTo($clientMACIPBg);
var nodeIP = (nodeClientObj.ip == "offline") ? "Offline" : nodeClientObj.ip;
$clientIP.html(nodeIP);
$eachClientContentBg.appendTo($clientListBg);
var clientListEventData = {"mac" : nodeClientObj.mac, "name" : client_name, "ip" : nodeIP, "callBack" : "AiMesh", "obj" : $(".aimesh_bg.info_right")[0]};
clientListEventData["adjust_panel_block_top"] = 10;
if(sw_mode == "1" && !nodeClientObj.amesh_isRe)
clientListEventData["adv_setting"] = true;
$eachClientBg.unbind("click");
if(nodeClientObj.isOnline)
$eachClientBg.click(clientListEventData, popClientListEditTable);
if(isSupport("force_roaming") && (nodeClientObj.isWL != 0 || !(nodeClientObj.isOnline))){
var isReNode = (_node_info.mac != cap_mac) ? true : false;
var $client_action_bg = $("<div>");
$client_action_bg.addClass("client_action_bg");
$client_action_bg.appendTo($clientNameBg);
var reconnect_control = client_get_reconnect_control(select_node_capability, isReNode);
var gen_bind_element = function() {
var $client_bind = $("<span>");
$client_bind.addClass("bind");
$client_bind.attr("title", "Bind");
if(nodeClientObj.amesh_bind_mac != ""){
$client_bind.addClass("unbind");
$client_bind.attr("title", "Unbind");
}
$client_bind.prependTo($client_action_bg);
var parm_node = _node_info;
if(nodeClientObj.amesh_papMac != "" && nodeClientObj.amesh_bind_mac != "" && nodeClientObj.amesh_papMac != nodeClientObj.amesh_bind_mac){
var $client_bind_notice = $("<span>");
$client_bind_notice.addClass("bind_notice");
$client_bind_notice.prependTo($client_action_bg);
$client_bind_notice.parent().find(".hover_pop_hint_bg").remove();
$client_bind_notice.unbind("click").click(function(e){
e = e || event;
e.stopPropagation();
});
var specific_node_data = aimesh_data.cfg_clientlist.filter(function(item, index, _array){
return (item.mac == nodeClientObj.amesh_bind_mac);
})[0];
var hint = "";
if(specific_node_data != undefined){
var node_location_info = transform_location(specific_node_data.mac, specific_node_data);
var node_name_location = handle_ui_model_name(specific_node_data.model_name, specific_node_data.ui_model_name) + "(" + node_location_info.location_text + ")";
hint += "This device is currently bound to #MODELNAME.".replace("#MODELNAME", node_name_location);
parm_node = specific_node_data;
}
else
hint += "This device is currently bound to #MODELNAME.".replace("#MODELNAME", nodeClientObj.amesh_bind_mac);
hint += "To optimize your connection quality, the system has automatically selected the best route for your device.";
var hint_parm = {
"text": hint,
"css": "bind_notice"
};
$client_bind_notice.removeClass("hover_pop_hint").addClass("hover_pop_hint");
$client_bind_notice.after(gen_hint_component(hint_parm));
}
var parm = {"client" : clientListEventData, "node" : parm_node};
$client_bind.click(parm, client_bind);
};
if(reconnect_control){
if(nodeClientObj.isOnline){
var $client_reconn = $("<span>");
$client_reconn.addClass("reconn");
$client_reconn.attr("title", "Optimization");
$client_reconn.appendTo($client_action_bg);
var parm = {"client" : clientListEventData, "node" : _node_info};
$client_reconn.click(parm, client_reconnect);
}
var bind_control = manage_get_bind_control(select_node_capability, isReNode);
if(bind_control)
gen_bind_element();
}
else if(nodeClientObj.amesh_papMac != "" && nodeClientObj.amesh_bind_mac != "" && nodeClientObj.amesh_papMac != nodeClientObj.amesh_bind_mac)
gen_bind_element();
}
var client_action_num = $clientNameBg.find(".client_action_bg > span").length;
switch(client_action_num){
case 1:
$client_name.css("width", "90%");
break;
case 2:
$client_name.css("width", "80%");
break;
case 3:
$client_name.css("width", "67%");
break;
}
}
return $clientListBg;
}
}
var client_reconnect_timeout = false;
function client_reconnect(parm){
closeAllPopup();
var e = event;
event.stopPropagation();
var node_info = parm.data.node;
var client_info = parm.data.client;
httpApi.nvramSet({
"device_list" : (node_info.mac).toUpperCase(),
"client_mac" : (client_info.mac).toUpperCase(),
"action_mode": "force_roaming"
});
$("#aimesh_hint_msg").empty();
$("#aimesh_hint_msg").append(popup_hint_api.get_component_text());
$("#aimesh_hint_msg .hint_text").append(popup_hint_api.get_component_loading());
$("#aimesh_hint_msg .hint_text").append($("<div>").addClass("client_reconnect_loading_text").html(htmlEnDeCode.htmlEncode("Your #CLIENTNAME is reconnecting to your AiMesh system.".replace("#CLIENTNAME", client_info.name))));
$("#aimesh_hint_msg").show();
adjust_panel_block_top("aimesh_hint_msg", 100);
client_reconnect_timeout = setTimeout(function(){
jstree_refresh();
$("#aimesh_hint_msg").empty();
$("#aimesh_hint_msg").append(popup_hint_api.get_component_text());
$("#aimesh_hint_msg").append(popup_hint_api.get_component_action());
var specific_client = clientList[client_info.mac];
if(specific_client.isOnline){
var specific_node_data = aimesh_data.cfg_clientlist.filter(function(item, index, _array){
return (item.mac == specific_client.amesh_papMac);
})[0];
if(specific_node_data != undefined){
var node_location_info = transform_location(specific_client.amesh_papMac, specific_node_data);
var hint = "Your #CLIENTNAME has reconnected to your #MODELNAME (#LOCATION).".replace("#CLIENTNAME", client_info.name).replace("#MODELNAME", handle_ui_model_name(specific_node_data.model_name, specific_node_data.ui_model_name)).replace("#LOCATION", node_location_info.location_text);
$("#aimesh_hint_msg .hint_text").append($("<div>").addClass("notice_text").html(htmlEnDeCode.htmlEncode(hint)));
}
else
$("#aimesh_hint_msg .hint_text").append($("<div>").addClass("notice_text").html("Client is disconnected " + client_info.name));
}
else
$("#aimesh_hint_msg .hint_text").append($("<div>").addClass("notice_text").html("Client is disconnected " + client_info.name));
$("#aimesh_hint_msg #action_canacl").hide();
$("#aimesh_hint_msg #action_ok").unbind("click");
$("#aimesh_hint_msg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").hide();
if(specific_node_data != undefined){
$("#jstree").jstree("deselect_all");
var id = "topo_" + specific_node_data.mac.replace(/:/g, '-');
$('#jstree').jstree('select_node', id);
}
jstree_refresh();
});
}, 1000*7);
}
var client_bind_timeout = false;
function client_bind(parm){
var refresh_and_select_node = function(_target_mac){
jstree_refresh();
$("#jstree").jstree("deselect_all");
var id = "topo_" + _target_mac.replace(/:/g, '-');
$('#jstree').jstree('select_node', id);
};
var display_bind_node_list = function(){
remove_mask();
remove_action_other();
$("#aimesh_hint_msg .hint_text").empty();
$("#aimesh_hint_msg .hint_text").append($("<div>").addClass("notice_text").html(htmlEnDeCode.htmlEncode("Select a node your #CLIENTNAME is going to bind:".replace("#CLIENTNAME", client_info.name))));
$("#aimesh_hint_msg .hint_text").append($("<div>").attr("id","not_support_bind_hint").addClass("notice_text hint").html("* There are some AiMesh device(s) in your system do not support client binding functionality. Even though this binding rule has been set up, your device might connect to one of these models."));
var gen_bind_node_component = function(_bind_support, _each_node_info){
var node_location_info = transform_location(_each_node_info.mac, _each_node_info);
var $model_info = $("<div>");
$model_info.addClass("notice_text horizontal_line")
if(_bind_support)
$model_info.css("cursor", "pointer");
$model_info.unbind("click");
if(_bind_support){
$model_info.click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg .hint_text .custom_radio_label").removeClass("checked");
$(this).find(".custom_radio_label").addClass("checked");
});
}
var $model_name = $("<span>").addClass("notice_text_blue model_info").html(handle_ui_model_name(_each_node_info.model_name, _each_node_info.ui_model_name));
if(!_bind_support)
$model_name.addClass("gray");
$model_info.append($model_name);
$model_info.append("<br>");
var $model_location = $("<span>").addClass("notice_text_location model_info").html(node_location_info.location_text);
if(!_bind_support)
$model_location.addClass("gray");
$model_info.append($model_location);
if(_bind_support){
var $model_check = $("<div>").addClass("custom_radio_bg").append($("<span>").addClass("custom_radio_label"));
var id = "client_bind_" + _each_node_info.mac.replace(/:/g, '-');
$model_check.attr({"id":id, "band_num":_each_node_info.band_num,"online":_each_node_info.online});
$model_info.append($model_check);
if(click_node_info.mac == _each_node_info.mac)
$model_check.find(".custom_radio_label").addClass("checked");
}
else
$model_info.append($("<span>").addClass("not_support_hint gray").html("(Not support binding)"));
$("#aimesh_hint_msg .hint_text").append($model_info);
}
var not_support_bind_node = [];
aimesh_data.cfg_clientlist.forEach(function(item, index, array){
var isReNode = (item.mac != cap_mac) ? true : false;
var node_capability = httpApi.aimesh_get_node_capability(item);
var bind_support = manage_get_bind_control(node_capability, isReNode);
if(!bind_support){
not_support_bind_node.push(item);
return;
}
gen_bind_node_component(true, item);
});
not_support_bind_node.forEach(function(item, index, array){
gen_bind_node_component(false, item);
});
if(not_support_bind_node.length > 0)
$("#aimesh_hint_msg .hint_text").find("#not_support_bind_hint").show();
else
$("#aimesh_hint_msg .hint_text").find("#not_support_bind_hint").hide();
$("#aimesh_hint_msg #action_canacl").show();
$("#aimesh_hint_msg #action_canacl").unbind("click");
$("#aimesh_hint_msg #action_canacl").click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").hide();
});
$("#aimesh_hint_msg #action_ok").show();
$("#aimesh_hint_msg #action_ok").unbind("click");
$("#aimesh_hint_msg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
gen_mask();
var current_node_mac = (click_node_info.mac).toUpperCase();
var target_mac = $("#aimesh_hint_msg .hint_text .custom_radio_label.checked").parent().attr('id').replace("client_bind_", "").replace(/-/g, ':').toUpperCase();
var client_mac = (client_info.mac).toUpperCase();
var target_online = $("#aimesh_hint_msg .hint_text .custom_radio_label.checked").parent().attr('online');
var target_band_num = $("#aimesh_hint_msg .hint_text .custom_radio_label.checked").parent().attr('band_num');
var transfer_parm = {"current_node_mac":current_node_mac, "target_mac":target_mac, "target_online":target_online, "target_band_num":target_band_num, "client_mac":client_mac};
if(current_node_mac == target_mac){//binding current node
client_bind_timeout = setTimeout(function(){
remove_mask();
display_bind_result("success", transfer_parm);
}, 1000*3);
}
else if(target_online == "0"){//target node is offline
client_bind_timeout = setTimeout(function(){
remove_mask();
remove_action_other();
display_bind_result("fail", transfer_parm);
}, 1000*3);
}
else{//do roaming
do_client_roaming(transfer_parm);
}
});
};
var display_bind_result = function(_step, _parm){
switch(_step){
case "success":
var specific_client = clientList[_parm.client_mac];
var specific_target_data = aimesh_data.cfg_clientlist.filter(function(item, index, _array){
return (item.mac == _parm.target_mac);
})[0];
var node_location_info = transform_location(_parm.target_mac, specific_target_data);
var result_text = "#CLIENTNAME has been bound to #MODELNAME (#LOCATION).".replace("#CLIENTNAME", specific_client.name).replace("#MODELNAME", handle_ui_model_name(specific_target_data.model_name, specific_target_data.ui_model_name)).replace("#LOCATION", node_location_info.location_text);
$("#aimesh_hint_msg .hint_text").empty();
$("#aimesh_hint_msg .hint_text").append($("<div>").addClass("notice_text").html(htmlEnDeCode.htmlEncode(result_text)));
remove_sta_binding_list_json(_parm.client_mac);
handle_sta_binding_list_json(_parm.target_mac, _parm.target_online, _parm.target_band_num, _parm.client_mac);
httpApi.nvramSet({
"sta_binding_list" : transform_sta_bind_json_to_string(aimesh_data.sta_binding_list_json),
"rc_service": "update_sta_binding",
"action_mode": "apply"
});
$("#aimesh_hint_msg #action_canacl").hide();
$("#aimesh_hint_msg #action_ok").show();
$("#aimesh_hint_msg #action_ok").unbind("click");
$("#aimesh_hint_msg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
refresh_and_select_node(_parm.target_mac);
$("#aimesh_hint_msg").hide();
});
break;
case "fail":
var specific_client = clientList[_parm.client_mac];
var specific_target_data = aimesh_data.cfg_clientlist.filter(function(item, index, _array){
return (item.mac == _parm.target_mac);
})[0];
var node_location_info = transform_location(_parm.target_mac, specific_target_data);
$("#aimesh_hint_msg .hint_text").empty();
var result_text = "";
result_text += htmlEnDeCode.htmlEncode("Your #CLIENTNAME is forced to bind to #MODELNAME.".replace("#CLIENTNAME", specific_client.name).replace("#MODELNAME", handle_ui_model_name(specific_target_data.model_name, specific_target_data.ui_model_name)));
result_text += "<br>";
result_text += htmlEnDeCode.htmlEncode("Due to the current weak connection, your #CLIENTNAME might lose its internet connection.".replace("#CLIENTNAME", specific_client.name));
result_text += htmlEnDeCode.htmlEncode("Are you sure to proceed?");
$("#aimesh_hint_msg .hint_text").append($("<div>").addClass("notice_text").html(result_text));
$("#aimesh_hint_msg #action_ok").unbind("click");
$("#aimesh_hint_msg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
remove_sta_binding_list_json(_parm.client_mac);
handle_sta_binding_list_json(_parm.target_mac, _parm.target_online, _parm.target_band_num, _parm.client_mac);
httpApi.nvramSet({
"sta_binding_list" : transform_sta_bind_json_to_string(aimesh_data.sta_binding_list_json),
"rc_service": "update_sta_binding",
"action_mode": "apply"
});
refresh_and_select_node(_parm.target_mac);
$("#aimesh_hint_msg").hide();
});
var $action_more_bg = $("<div>");
$action_more_bg.addClass("action_more_bg");
$retry = $("<span>").html("Things to try");
$retry.unbind("click");
$retry.click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").find(".action_more_bg").remove();
$("#aimesh_hint_msg .hint_text").empty();
var hint = "";
hint += htmlEnDeCode.htmlEncode("There might be some interferences between Your #CLIENTNAME and #MODELNAME.".replace("#CLIENTNAME", specific_client.name).replace("#MODELNAME", handle_ui_model_name(specific_target_data.model_name, specific_target_data.ui_model_name)));
hint += "<br>";
hint += htmlEnDeCode.htmlEncode('Move your devices closer to each other and click "Retry."');
$("#aimesh_hint_msg .hint_text").html(hint);
$("#aimesh_hint_msg #action_ok").unbind("click");
$("#aimesh_hint_msg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
gen_mask();
if(specific_target_data.online != "0"){
client_bind_timeout = setTimeout(function(){
remove_mask();
remove_action_other();
display_bind_result("fail", _parm);
}, 1000*3);
}
else
do_client_roaming(_parm);
});
});
$action_more_bg.append($retry);
$("#aimesh_hint_msg").append($action_more_bg);
break;
}
};
var do_client_roaming = function(_parm){
httpApi.nvramSet({
"device_list" : _parm.current_node_mac,
"client_mac" : _parm.client_mac,
"target_ap": _parm.target_mac,
"block_time": 20,
"action_mode": "force_roaming"
});
var count = 0;
var timer = 7;
var client_has_offline = false;
var roaming_result = false;
var interval_client_check = setInterval(function(){
client_list_refresh();
var specific_client = clientList[client_info.mac];
if(specific_client != undefined && specific_client.isOnline && specific_client.amesh_papMac == _parm.target_mac)
roaming_result = true;
else if(count >= timer)
roaming_result = true;
if(roaming_result){
if($("#aimesh_hint_msg").css("display") != "none"){
remove_mask();
remove_action_other();
if(specific_client != undefined && specific_client.amesh_papMac == _parm.target_mac)//roaming success
display_bind_result("success", _parm);
else//roaming fail
display_bind_result("fail", _parm);
}
clearInterval(interval_client_check);
}
count++;
},3000);
}
var remove_sta_binding_list_json = function(_remove_client_mac){
var sta_bind_json = aimesh_data.sta_binding_list_json;
for(var node_mac in sta_bind_json) {
var client_bind_list = sta_bind_json[node_mac].client;
for(var client_mac in client_bind_list){
if(client_mac == _remove_client_mac)
delete aimesh_data.sta_binding_list_json[node_mac]["client"][client_mac];
}
}
};
var handle_sta_binding_list_json = function(_target_mac, _target_online, _target_band_num, _client_mac){
if(aimesh_data.sta_binding_list_json.hasOwnProperty(_target_mac)){
aimesh_data.sta_binding_list_json[_target_mac]["enable"] = _target_online;
if(aimesh_data.sta_binding_list_json[_target_mac]["client"].hasOwnProperty(_client_mac)){
aimesh_data.sta_binding_list_json[_target_mac]["client"][_client_mac]["band_index"] = transform_band_index(_target_band_num);
}
else{
aimesh_data.sta_binding_list_json[_target_mac]["client"][_client_mac] = new setSTAClientBindAttr();
aimesh_data.sta_binding_list_json[_target_mac]["client"][_client_mac]["band_index"] = transform_band_index(_target_band_num);
}
}
else{
aimesh_data.sta_binding_list_json[_target_mac] = new setSTABindAttr();
aimesh_data.sta_binding_list_json[_target_mac]["enable"] = _target_online;
aimesh_data.sta_binding_list_json[_target_mac]["client"][_client_mac] = new setSTAClientBindAttr();
aimesh_data.sta_binding_list_json[_target_mac]["client"][_client_mac]["band_index"] = transform_band_index(_target_band_num);
}
};
var gen_mask = function(){
var $mask_bg = popup_hint_api.get_component_mask();
$mask_bg.append(popup_hint_api.get_component_loading());
$mask_bg.find(".cssload-bellContainer").addClass("center");
$("#aimesh_hint_msg").append($mask_bg);
};
var remove_mask = function(){
$("#aimesh_hint_msg .mask_bg").remove();
}
var remove_action_other = function(){
$("#aimesh_hint_msg .action_more_bg").remove();
};
closeAllPopup();
var e = event;
event.stopPropagation();
var click_node_info = parm.data.node;
var client_info = parm.data.client;
$("#aimesh_hint_msg").empty();
$("#aimesh_hint_msg").append(popup_hint_api.get_component_text());
$("#aimesh_hint_msg").append(popup_hint_api.get_component_action());
if(clientList[client_info.mac].amesh_bind_mac != ""){
var client_name = (clientList[client_info.mac].nickName == "") ? clientList[client_info.mac].name : clientList[client_info.mac].nickName;
var specific_node_data = aimesh_data.cfg_clientlist.filter(function(item, index, _array){
return (item.mac == clientList[client_info.mac].amesh_bind_mac);
})[0];
var hint = "";
if(specific_node_data != undefined){
var node_location_info = transform_location(clientList[client_info.mac].amesh_bind_mac, specific_node_data);
hint = "The system is going to unbind #CLIENTNAME from #MODELNAME (#LOCATION). Do you want to proceed?".replace("#CLIENTNAME", client_name).replace("#MODELNAME", handle_ui_model_name(click_node_info.model_name, click_node_info.ui_model_name)).replace("#LOCATION", node_location_info.location_text);
}
else
hint = "The system is going to unbind #CLIENTNAME from #MODELNAME (#LOCATION). Do you want to proceed?".replace("#CLIENTNAME", client_name).replace("#MODELNAME", clientList[client_info.mac].amesh_bind_mac).replace("(#LOCATION)", "");
$("#aimesh_hint_msg .hint_text").html(htmlEnDeCode.htmlEncode(hint));
$("#aimesh_hint_msg #action_canacl").show();
$("#aimesh_hint_msg #action_canacl").click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").hide();
});
$("#aimesh_hint_msg #action_ok").show();
$("#aimesh_hint_msg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
gen_mask();
remove_sta_binding_list_json(client_info.mac);
httpApi.nvramSet({
"sta_binding_list" : transform_sta_bind_json_to_string(aimesh_data.sta_binding_list_json),
"rc_service": "update_sta_binding",
"action_mode": "apply"
});
setTimeout(function(){
$("#aimesh_hint_msg").hide();
jstree_refresh();
}, 1000*3);
});
}
else{
var acl_and_client_bind_count = function(){
var status = {"acl_max_count":0, "acl_all_allow":true, "client_bind_count":0, "client_bind_allow_maximum":64, "acl_and_client_bind_allow_maximum":64};
if(isSupport("acl96"))
status.acl_and_client_bind_allow_maximum = 96;
else{
var cfg_re_maxnum = httpApi.hookGet("get_onboardingstatus").cfg_re_maxnum;
status.acl_and_client_bind_allow_maximum = 64 - (cfg_re_maxnum * 2);
}
var sta_binding_list = decodeURIComponent(httpApi.nvramCharToAscii(["sta_binding_list"], true).sta_binding_list);
var each_node_rule = sta_binding_list.split("<");
$.each(each_node_rule, function(index, value){
if(value != ""){
var node_client_rule = value.split(">");
var node_mac = "";
$.each(node_client_rule, function(index, value){
switch(index){
case 2://client list
var each_client = value.split("|");
$.each(each_client, function(index, value){
status.client_bind_count++;
});
break;
}
});
}
});
for(var i = 0; i < wl_info.wl_if_total; i += 1){
var wl_maclist_x = httpApi.nvramGet(["wl" + i + "_maclist_x"], true)["wl" + i + "_maclist_x"];
var wl_macmode = httpApi.nvramGet(["wl" + i + "_macmode"], true)["wl" + i + "_macmode"];
if(wl_macmode == "deny")
status.acl_all_allow = false;
if((isSupport("acl96") && wl_macmode == "deny") || !isSupport("acl96")){
if(wl_maclist_x != ""){
var temp_count = (wl_maclist_x.split('&#60').length) - 1;
status.acl_max_count = Math.max(temp_count, status.acl_max_count);
}
}
}
return status;
};
var rule_status = acl_and_client_bind_count();
if(isSupport("acl96") && rule_status.client_bind_count >= rule_status.client_bind_allow_maximum){
$("#aimesh_hint_msg .hint_text").append($("<div>").html("Your rules have reached the maximum."));
$("#aimesh_hint_msg .hint_text").append($("<div>").html("Please delete unused rule if you want to add new rules."));
$("#aimesh_hint_msg .hint_text").append($("<div>").addClass("text_emphasize").html("- AiMesh client binding rule"));/* untranslated */
$("#aimesh_hint_msg #action_canacl").hide();
$("#aimesh_hint_msg #action_ok").show();
$("#aimesh_hint_msg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").hide();
});
}
else if((isSupport("acl96") && !rule_status.acl_all_allow && rule_status.client_bind_count + rule_status.acl_max_count >= rule_status.acl_and_client_bind_allow_maximum) ||
(!isSupport("acl96") && rule_status.client_bind_count + rule_status.acl_max_count >= rule_status.acl_and_client_bind_allow_maximum)){
$("#aimesh_hint_msg .hint_text").append($("<div>").html("Your rules have reached the maximum."));
$("#aimesh_hint_msg .hint_text").append($("<div>").html("Please delete unused rule if you want to add new rules."));
if(rule_status.client_bind_count != 0)
$("#aimesh_hint_msg .hint_text").append($("<div>").addClass("text_emphasize").html("- AiMesh client binding rule"));
if(rule_status.acl_max_count != 0)
$("#aimesh_hint_msg .hint_text").append($("<div>").addClass("text_emphasize").html("- MAC filter list"));
$("#aimesh_hint_msg #action_canacl").hide();
$("#aimesh_hint_msg #action_ok").show();
$("#aimesh_hint_msg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").hide();
});
}
else{
if(aimesh_data.cfg_clientlist != undefined && aimesh_data.cfg_clientlist != "")
display_bind_node_list();
else{
$("#aimesh_hint_msg .hint_text").append($("<div>").addClass("notice_text").html("Topology Error."));/* untranslated */
$("#aimesh_hint_msg #action_canacl").hide();
$("#aimesh_hint_msg #action_ok").show();
$("#aimesh_hint_msg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").hide();
});
}
}
}
$("#aimesh_hint_msg").show();
adjust_panel_block_top("aimesh_hint_msg", 100);
}
function client_remove_client_upload_icon(_clientMac){
delete aimesh_node_client_upload_icon[_clientMac];
}
function client_get_reconnect_control(_node_capability, _isReNode){
var result = false;
if(_isReNode) {
if(_node_capability.manual_force_roaming != undefined)
result = (_node_capability.manual_force_roaming == undefined) ? false: _node_capability.manual_force_roaming;
}
else {
if(isSupport("force_roaming"))
result = true;
}
return result;
}
function display_network_block(){
var specific_node_data = aimesh_data.cfg_clientlist.filter(function(item, index, _array){
return (item.mac == current_click_mac);
})[0];
if(specific_node_data != undefined){
$("#network_block").show();
var isReNode = (current_click_mac != cap_mac) ? true : false;
if(isReNode){
$("#network_block .wan_info").hide();
var _signal_quality = get_connect_quality(specific_node_data);
$("#network_block .uplink_info").show();
network_set_uplink_info(specific_node_data, _signal_quality);
$("#network_block .backhaul_info").show();
network_set_backhaul_info(specific_node_data, _signal_quality);
$("#network_block .fronthaul_info").show();
network_set_fronthaul_info(specific_node_data);
}
else{
$("#network_block .wan_info").show();
network_set_wan_info();
$("#network_block .uplink_info").hide();
$("#network_block .backhaul_info").hide();
$("#network_block .fronthaul_info").show();
network_set_fronthaul_info(specific_node_data);
}
$("#network_block .fronthaul_info .separation_line").unbind("click");
$("#network_block .fronthaul_info .separation_line").click(function(e){
e = e || event;
e.stopPropagation();
var content_status = $(this).next().css("display");
if(content_status == "none"){
$(this).next().slideDown();
$(this).find("p").removeClass("hide");
}
else{
$(this).next().slideUp();
$(this).find("p").removeClass("hide").addClass("hide");
}
});
$("#network_block .port_status_info").hide();
if(isSupport("NEW_PHYMAP")){
var show_ports_status = false;
if(isReNode){
show_ports_status = select_node_capability.port_status;
}
else
show_ports_status = true;
if(show_ports_status){
$("#network_block .port_status_info").show();
httpApi.get_port_status_array(current_click_mac, function(port_info){
var $port_status_content = $("#network_block .port_status_info #port_status_content").empty();
if(Object.keys(port_info).length == 0 || specific_node_data.online == "0")
$port_status_content.html("<div class='manage_disconnected'>No data in table.</div>");
else{
var show_notice = false;
var $port_status_bg = $("<div>").addClass("port_status_bg").appendTo($port_status_content);
var $label_W_bg = $("<div>").addClass("label_W_bg").appendTo($port_status_bg);
var $label_L_bg = $("<div>").addClass("label_L_bg").appendTo($port_status_bg);
var error_port_list = [];
$.each(port_info, function(label, label_array){
$.each(port_info[label], function(index, port_item){
var $port_bg = $("<div>").attr({"title":port_item.link_rate_text});
if(label == "WAN")
$port_bg.appendTo($label_W_bg);
else if(label == "LAN")
$port_bg.appendTo($label_L_bg);
else
return true;
var $port_icon = $("<div>").addClass("port_icon").appendTo($port_bg);
if(port_item.is_on == "1"){
if(port_item.link_rate_status == "1")
$port_icon.addClass("conn");
else
$port_icon.addClass("warn");
}
else if(port_item.is_on == "0"){
if(port_item.cap_support.USB){
if(port_item.hasOwnProperty("devices")){
$port_icon.addClass("conn");
}
else
$port_icon.addClass("unplug");
}
else
$port_icon.addClass("unplug");
}
if(port_item.cap_support.WAN){
$("<div>").addClass("wan_icon").appendTo($port_icon);
if(port_item.special_port_name != "")
$("<span>").addClass("port_text").html(htmlEnDeCode.htmlEncode(port_item.special_port_name)).appendTo($port_bg);
}
else if(port_item.cap_support.LAN){
if(port_item.special_port_name != "")
$("<span>").addClass("port_text").html(htmlEnDeCode.htmlEncode(port_item.special_port_name)).appendTo($port_bg);
else
$("<div>").addClass("lan_idx").html(htmlEnDeCode.htmlEncode(port_item.label_idx)).appendTo($port_icon);
}
else if(port_item.cap_support.USB){
$port_icon.addClass("USB");
if(port_item.special_port_name != "")
$("<span>").addClass("port_text").html(htmlEnDeCode.htmlEncode(port_item.special_port_name)).appendTo($port_bg);
}
else if(port_item.cap_support.MOCA){
$port_icon.addClass("MoCA");
if(port_item.special_port_name != "")
$("<span>").addClass("port_text").html(htmlEnDeCode.htmlEncode(port_item.special_port_name)).appendTo($port_bg);
}
if(port_item.link_rate_status != "1"){
show_notice = true;
error_port_list.push(port_item);
}
});
});
var $port_status_icon_desc = $("<div>").addClass("port_status_icon_desc").appendTo($port_status_content);
$("<div>").addClass("conn").html("Connected").appendTo($port_status_icon_desc);
$("<div>").addClass("warn").html("Notice").appendTo($port_status_icon_desc);
$("<div>").addClass("unplug").html("Unplugged").appendTo($port_status_icon_desc);
var $port_status_notice_icon = $("#network_block .port_status_info .port_status_notice_icon");
if(show_notice){
$port_status_notice_icon.css("display", "inline-block");
$port_status_notice_icon.unbind("click").click(function(e){
closeAllSelect();
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").empty();
$("#aimesh_hint_msg").append(popup_hint_api.get_component_text());
$("#aimesh_hint_msg").append(popup_hint_api.get_component_action());
var $hint_text_bg = $("#aimesh_hint_msg .hint_text");
$hint_text_bg.append($("<div>").html("The connection speed on these port(s) can be improved. Please refer to the following results/tips to troubleshoot."));
$hint_text_bg.append("<div class='height_space'></div>");
var $error_port_list = $("<div>").appendTo($hint_text_bg);
$.each(error_port_list, function(index, port_item){
var display_name = ((port_item.special_port_name == "") ? port_item.label_port_name : port_item.special_port_name);
var $port_item = $("<div>").addClass("port_status_notice_item warn").html(htmlEnDeCode.htmlEncode(display_name)).appendTo($error_port_list);
});
$("<div>").css({"background":"rgb(255 255 255 / 20%)", "height":"1px", "margin":"10px 0"}).appendTo($hint_text_bg);
$hint_text_bg.append($("<div>").css({"margin":"12px 0px 6px 0px"}).html("Things to check :"));
var $help_item = $("<ol>").addClass("ol_item").appendTo($hint_text_bg);
$("<li>").addClass("notice_text_gray").html("Replace your Ethernet cable with #ETHCABLE or newer.".replace("#ETHCABLE", "Cat 5e")).appendTo($help_item);
$("<li>").addClass("notice_text_gray").html("A loose connection on a network cable or cable with moisture damage may hold back your internet speed.").appendTo($help_item);
$("<li>").addClass("notice_text_gray").html("An obsolete modem may throttle your internet speed down.").appendTo($help_item);
$("<li>").addClass("notice_text_gray").html("An older device may slow down your connection speed.").appendTo($help_item);
$("<li>").addClass("notice_text_gray").html("Double check your internet service plan with the ISP.").appendTo($help_item);
$("#aimesh_hint_msg #action_canacl").hide();
$("#aimesh_hint_msg #action_ok").show();
$("#aimesh_hint_msg #action_ok").unbind("click");
$("#aimesh_hint_msg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").hide();
});
$("#aimesh_hint_msg").show();
adjust_panel_block_top("aimesh_hint_msg", 100);
});
}
else
$port_status_notice_icon.hide();
}
});
}
var MoCA_nodes_info = [];
if(specific_node_data.online == "1"){
httpApi.get_port_status("all", function(response){
if(response["port_info"] != undefined){
$.each(response["port_info"], function(mac, port_info){
var AiMesh_node = {"support":false, "mac":"", "name":"", "MoCA_info":[]};
AiMesh_node.mac = mac;
AiMesh_node.name = mac;
var specific_node_data = aimesh_data.cfg_clientlist.filter(function(item, index, array){
return (item.mac == mac);
})[0];
if(specific_node_data != undefined){
var node_location_info = transform_location(specific_node_data.mac, specific_node_data);
AiMesh_node.name = handle_ui_model_name(specific_node_data.model_name, specific_node_data.ui_model_name) + " (" + node_location_info.location_text + ")";
}
$.each(port_info, function(index, data){
var label = index.substr(0,1);
if(label == "C"){
if(data.cap_support.MOCA){
AiMesh_node.support = true;
$.each(data.devices, function(devices_idx, devices_info){
var MoCA_node = {"node_id":"", "ver":"", "mac":"", "nodes":[]};
MoCA_node.node_id = devices_info.node_id;
MoCA_node.ver = (devices_info.moca_ver).trim();
MoCA_node.mac = (devices_info.macaddr).toUpperCase();
MoCA_node.nodes = JSON.parse(JSON.stringify(devices_info.nodes));
AiMesh_node.MoCA_info.push(MoCA_node);
});
}
}
});
MoCA_nodes_info.push(AiMesh_node);
});
}
var specific_AiMesh_node = MoCA_nodes_info.filter(function(item, index, array){
return (item.mac == specific_node_data.mac)
})[0];
if(specific_AiMesh_node != undefined && specific_AiMesh_node.support){
$("#network_block .MoCA_port_status").show();
var $MoCA_port_status_content = $("#network_block .MoCA_port_status #MoCA_port_status_content").empty();
$.each(specific_AiMesh_node.MoCA_info, function(index, node_info){
var nodes = node_info.nodes;
$.each(node_info.nodes, function(index, each_node){
var each_node_mac = each_node.mac.toUpperCase();
if(each_node_mac != "" && each_node_mac != node_info.mac){
var $MoCA_node_cntr = $("<div>").addClass("MoCA_node_container").appendTo($MoCA_port_status_content);
var current_AiMesh_node = MoCA_nodes_info.filter(function(item, index, array){
return (item.mac == each_node_mac)
})[0];
var model_name = each_node_mac;
if(current_AiMesh_node != undefined){
model_name = current_AiMesh_node.name;
}
$("<div>").html(htmlEnDeCode.htmlEncode(model_name)).appendTo($MoCA_node_cntr);
var $sub_info_cntr = $("<div>").addClass("MoCA_node_sub_info").appendTo($MoCA_node_cntr);
var node_phy_rate = MoCA_transform_unit(each_node.phyrate);
$("<div>").addClass("MoCA_PHY_rate " + node_phy_rate.css).attr({"title":"PHY rate"}).html(htmlEnDeCode.htmlEncode(node_phy_rate.rate)).appendTo($sub_info_cntr);
$("<div>").attr({"title":"MAC address"}).html(htmlEnDeCode.htmlEncode(each_node_mac)).appendTo($sub_info_cntr);
$("<div>").attr({"title":"Hardware Version"}).html(htmlEnDeCode.htmlEncode("ver. " + each_node.moca_ver)).appendTo($sub_info_cntr);
}
});
});
if($MoCA_port_status_content.children().length == 0)
$MoCA_port_status_content.html("<div class='manage_disconnected'>No data in table.</div>");
}
else{
$("#network_block .MoCA_port_status").hide();
}
function MoCA_transform_unit(_rate){
var result = {"rate":0, "css":"weak"};
_rate = parseInt(_rate);
if(isNaN(_rate))
_rate = 0;
else if(_rate < 0)
_rate = 0;
result.rate = Math.round(_rate*10)/10 + " Mbps";
if(_rate > 1000){
result.css = "great";
}
return result;
}
});
}
else{
$("#network_block .MoCA_port_status").hide();
}
}
}
else
$("#network_block").hide();
}
function network_set_wan_info(){
$("#network_block .wan_status_bg.wan1").hide();
var connect_attr = function(){
this.status = "disconnected";
this.status_title = "Disconnected";
this.ip = "- -. - -. - -. - -";
this.ip_title = "WAN IP";
this.proto_title = "- -";
this.wan_title = "WAN Status";
};
var set_wan_connect_info = function(_connect_info, _index){
var $wan_info_bg = $("#network_block .wan_status_bg.wan" + _index + "");
$wan_info_bg.find("#wan_connect_status").removeClass().addClass("connect_status");
$wan_info_bg.find(".connect_icon_bg").removeClass().addClass("connect_icon_bg");
$wan_info_bg.find(".connect_title").html(_connect_info.wan_title);
$wan_info_bg.find("#wan_connect_status").html(_connect_info.status_title);
$wan_info_bg.find("#wan_connect_status").addClass(_connect_info.status);
$wan_info_bg.find(".connect_icon_bg").addClass(_connect_info.status);
$wan_info_bg.find("#wan_connect_ip_title").html(_connect_info.ip_title);
$wan_info_bg.find("#wan_connect_ip").html(_connect_info.ip);
$wan_info_bg.find("#wan_connect_type").html(_connect_info.proto_title);
}
if(isSwMode("rt")){
var wan_array = [0];
if(dualwan_enabled){
wan_array.push(1);
$("#network_block .wan_status_bg.wan1").show();
}
$.each(wan_array, function(index, value){
var connect_info =new connect_attr();
var wan_index = value;
var wanInfo = httpApi.getWanInfo(wan_index);
if(dualwan_enabled)
connect_info.wan_title = (value == 0) ? "Primary WAN" : "Secondary WAN";
else
connect_info.wan_title = "WAN Status";
connect_info.status = wanInfo.status;
connect_info.status_title = wanInfo.status_text;
if(wanInfo.status == "connected"){
connect_info.ip = wanInfo.ipaddr;
connect_info.proto_title = wanInfo.proto_text;
}
set_wan_connect_info(connect_info, value);
});
}
else if(isSwMode("ap")){
var connect_proto_array = {"dhcp":"Automatic IP", "static": "Static IP", "pppoe": "PPPoE","pptp": "PPTP","l2tp": "L2TP"};
var connect_info = new connect_attr();
connect_info.status = "connect";
connect_info.status_title = "AP Mode";
connect_info.ip = httpApi.nvramGet(["lan_ipaddr"], true).lan_ipaddr;
connect_info.ip_title = "LAN IP";
var lan_proto = httpApi.nvramGet(["lan_proto"], true).lan_proto;
if(lan_proto != "")
connect_info.proto_title = connect_proto_array[lan_proto];
set_wan_connect_info(connect_info, 0);
}
}
function network_set_uplink_info(_node_info, _signal_quality){
$("#network_block .uplink_info #uplink_connect_type").removeClass().addClass("uplink_type_title " + _signal_quality.type + " " + _signal_quality.css + "");
$("#network_block .uplink_info #uplink_connect_type").html(_signal_quality.type_text);
$("#network_block .uplink_info #uplink_connect_ip").html(_node_info.ip);
$("#network_block .uplink_info .uplink_icon_bg").children().removeClass().addClass("uplink_type_icon " + _signal_quality.type + " " + _signal_quality.css + "");
$("#network_block #uplink_type_mode_bg").hide();
if(_signal_quality.type == "plc" && _signal_quality.type_mode != ""){
$("#network_block #uplink_type_mode_bg").show();
$("#network_block #uplink_type_mode_bg #uplink_type_mode").removeClass().addClass("uplink_type_title " + _signal_quality.css + "");
$("#network_block #uplink_type_mode_bg #uplink_type_mode").html(_signal_quality.type_mode);
}
}
function get_connect_quality(_node_info){
var _re_online = _node_info.online;
var _re_path = handle_re_path(_node_info.re_path);
var _quality_info = "";
var result = {"type":"wired", "quality":0, "css":"wired disconnected", "type_text":"Ethernet", "quality_text":"Disconnected", "type_mode":""};
if(_re_path <= 0 && _re_online == "1")
return result;
else{
if(_re_path == "1" || _re_path == "16" || _re_path == "32" || _re_path == "64"){
var real_port_type = gen_real_port_type(_node_info);
if(real_port_type.type == "eth"){
result.type = "wired";
result.type_text = "Ethernet";
}
else if(real_port_type.type == "plc"){
result.type = "plc";
result.type_text = "Powerline";
}
else if(real_port_type.type == "moca"){
result.type = "moca";
result.type_text = "MoCA Ports";
}
_quality_info = _node_info.wired_port;
if(_re_online == "1"){
if(real_port_type.type == "eth"){
result.quality = 3;
result.css = "wired great G";
result.quality_text = "Great";
var wired_map = {"T":3,"F":3,"Q":3,"G":3,"M":1,"X":0};
if(_quality_info != undefined){
if("wan_port" in _quality_info) {
if("WAN 0" in _quality_info.wan_port) {
if("link_rate" in _quality_info.wan_port["WAN 0"]) {
var link_rate = _quality_info.wan_port["WAN 0"].link_rate;
if(link_rate != ""){
result.css = "wired " + link_rate;
result.quality = wired_map[link_rate];
if(result.quality == 3){
result.css += " great";
result.quality_text = "Great";
}
else if(result.quality == 1){
result.css += " weak";
result.quality_text = "Normal";
}
}
}
}
}
}
}
else if(real_port_type.type == "plc"){
result.quality = 3;
result.css = "plc great";
result.quality_text = "Great";
if("plc_status" in _node_info) {
var _mode = _node_info.plc_status.mode;
var _link_rate = parseInt(_node_info.plc_status.link_rate);
if(_mode != undefined && _mode != "" && _link_rate != undefined && !isNaN(_link_rate)){
result.type_mode = _mode;
if(_link_rate < 100){
result.quality = 1;
result.css = "plc weak";
result.quality_text = "Weak";
}
else{
if(_mode == "MIMO"){
if(_link_rate >= 800)
result.quality_text = "Great";
else if(_link_rate < 800 && _link_rate >= 400)
result.quality_text = "OK";
else if(_link_rate < 400 && _link_rate >= 100)
result.quality_text = "Normal";
}
else if(_mode == "SISO"){
if(_link_rate < 800 && _link_rate >= 100)
result.quality_text = "Normal";
}
}
}
}
}
else if(real_port_type.type == "moca"){
result.quality = 3;
result.css = "moca great";
result.quality_text = "Great";
if("moca_status" in _node_info) {
var _link_rate = parseInt(_node_info.moca_status.link_rate);
if(_link_rate != undefined && !isNaN(_link_rate)){
if(_link_rate > 2000)
result.quality_text = "Great";
else if(_link_rate >= 1000)
result.quality_text = "OK";
else{
result.quality = 1;
result.css = "moca weak";
result.quality_text = "Weak";
}
}
}
}
}
else{
result.quality = 0;
if(real_port_type.type == "eth")
result.css = "wired disconnected";
else if(real_port_type.type == "plc")
result.css = "plc disconnected";
else if(real_port_type.type == "moca")
result.css = "moca disconnected";
result.quality_text = "Disconnected";
}
}
else if(_re_path == "2"){
_quality_info = _node_info.rssi2g
result.type = "wireless";
result.type_text = "Wireless - 2.4GHz";
if(_re_online == "1"){
result.quality = 1;
result.css = "wl_2g weak";
result.quality_text = "Weak";
}
else{
result.quality = 0;
result.css = "disconnected";
result.quality_text = "Disconnected";
}
}
else if(_re_path == "128"){
_quality_info = _node_info.rssi6g
result.type = "wireless";
result.type_text = "Wireless - 6GHz";
if(_re_online == "1"){
var rssi = parseInt(_quality_info);
var css = "weak";
result.quality = 1;
result.css = "wl_6g " + css;
result.quality_text = "Weak";
if(!isNaN(rssi)){
if(rssi > -70){
result.quality = 3;
css = "great";
result.quality_text = "Great";
}
else if(rssi <= -70 && rssi >= -80){
result.quality = 2;
css = "ok";
result.quality_text = "OK";
}
else if(rssi < -80){
result.quality = 1;
css = "weak";
result.quality_text = "Weak";
}
result.css = "wl_6g " + css;
}
}
else{
result.quality = 0;
result.css = "disconnected";
result.quality_text = "Disconnected";
}
}
else{
_quality_info = _node_info.rssi5g
result.type = "wireless";
result.type_text = "Wireless - 5GHz";
if(_re_online == "1"){
var rssi = parseInt(_quality_info);
var css = "weak";
result.quality = 1;
result.css = "wl_5g " + css;
result.quality_text = "Weak";
if(!isNaN(rssi)){
if(rssi > -70){
result.quality = 3;
css = "great";
result.quality_text = "Great";
}
else if(rssi <= -70 && rssi >= -80){
result.quality = 2;
css = "ok";
result.quality_text = "OK";
}
else if(rssi < -80){
result.quality = 1;
css = "weak";
result.quality_text = "Weak";
}
}
if(_re_path == "4" || _re_path == "6"){
result.type_text = "Wireless - 5GHz";
result.css = "wl_5g " + css;
}
else if(_re_path == "8" || _re_path == "10"){
/*result.type_text = "Wireless - 5GHz-2";
result.css = "wl_5g_2 " + css;*/
result.type_text = "Wireless - 5GHz";
result.css = "wl_5g " + css;
}
else{
result.type_text = "Wireless - 5GHz";
result.css = "wl_5g " + css;
}
}
else{
result.quality = 0;
result.css = "disconnected";
result.quality_text = "Disconnected";
}
}
return result;
}
}
function gen_real_port_type(_node_info){
var result = {type:"eth", speed:"G"};
var interface_mapping = [{value:"1", type:"eth"}, {value:"2", type:"wifi"}, {value:"3", type:"plc"}, {value:"4", type:"moca"}];//Type
var eth_rate_mapping = [{value:"1", type:"M"}, {value:"2", type:"M"}, {value:"3", type:"G"}, {value:"4", type:"F"}, {value:"5", type:"Q"},
{value:"6", type:"T"}, {value:"7", type:"T"}];//SubType
var eth_re_path_sequence = {"1":1, "16":2, "32":3, "64":4};
var eth_mapping_idx = ((eth_re_path_sequence[_node_info.re_path] == undefined) ? 0 : (eth_re_path_sequence[_node_info.re_path]));
var eth_current_idx = 1;
if(_node_info.re_path == "1" || _node_info.re_path == "16" || _node_info.re_path == "32" || _node_info.re_path == "64"){
if("capability" in _node_info){
if("21" in _node_info.capability) {
var multiple_uplink_port = _node_info.capability["21"];
if(multiple_uplink_port["Ports"] != undefined) {
$.each(multiple_uplink_port["Ports"], function( index, value ){
var conn_type = "";
var port_obj = value;
var if_type = interface_mapping.filter(function(item, index, _array){
return (item.value == port_obj.Type);
})[0];
if(if_type != undefined){
var rate_type = "";
switch(if_type.value){
case "1":
if(eth_current_idx == eth_mapping_idx){
result.type = "eth";
rate_type = eth_rate_mapping.filter(function(item, index, _array){
return (item.value == port_obj.SubType);
})[0];
if(rate_type != undefined && rate_type != "")
result.speed = rate_type.type;
return false;
}
eth_current_idx++;
break;
case "3":
if(eth_current_idx == eth_mapping_idx){
result.type = "plc";
return false;
}
eth_current_idx++;
break;
case "4":
if(eth_current_idx == eth_mapping_idx){
result.type = "moca";
return false;
}
eth_current_idx++;
break;
}
}
});
}
}
}
}
return result;
}
function network_set_backhaul_info(_node_info, _signal_quality){
var re_path = handle_re_path(_node_info.re_path);
var backhaul_parm = {"css":"wired", "band_text":"Ethernet", "mac":"", "ssid":"", "band":""};
backhaul_parm.mac = cap_mac;
if(re_path == "1" || re_path == "16" || re_path == "32" || re_path == "64"){
backhaul_parm.css = "wired";
backhaul_parm.band_text = "Ethernet";
var wired_mac = _node_info.mac;
var papObj = aimesh_data.cfg_clientlist.filter(function(item, index, array){
return ($.inArray(wired_mac, item.wired_mac) != -1)
});
var lastPapObj = papObj[papObj.length - 1];
if(lastPapObj != undefined)
backhaul_parm.mac = lastPapObj.mac;
backhaul_parm.band = "wired";
backhaul_parm.sta_mac = _node_info.mac;
if(_signal_quality.type == "plc"){
backhaul_parm.band_text = "Powerline";
backhaul_parm.band = "plc";
}
else if(_signal_quality.type == "moca"){
backhaul_parm.band_text = "MoCA Ports";
backhaul_parm.band = "moca";
}
}
else if(re_path == "2"){
backhaul_parm.css = "wl_2g";
backhaul_parm.band_text = "Wireless - 2.4GHz";
var papObj = aimesh_data.cfg_clientlist.filter(function(item, index, array){
return (item.ap2g == _node_info.pap2g);
})[0];
if(papObj != undefined)
backhaul_parm.mac = papObj.mac;
if(_node_info.pap2g_ssid != undefined)
backhaul_parm.ssid = _node_info.pap2g_ssid;
backhaul_parm.band = "2G";
backhaul_parm.sta_mac = _node_info.sta2g;
}
else if(re_path == "128"){
backhaul_parm.css = "wl_6g";
backhaul_parm.band_text = "Wireless - 6GHz";
var papObj = aimesh_data.cfg_clientlist.filter(function(item, index, array){
return (item.ap6g == _node_info.pap6g);
})[0];
if(papObj != undefined)
backhaul_parm.mac = papObj.mac;
if(_node_info.pap6g_ssid != undefined)
backhaul_parm.ssid = _node_info.pap6g_ssid;
backhaul_parm.band = "6G";
backhaul_parm.sta_mac = _node_info.sta6g;
}
else if(re_path <= 0){
backhaul_parm.css = "wired";
backhaul_parm.band_text = "Ethernet";
backhaul_parm.band = "wired";
backhaul_parm.mac = cap_mac;
backhaul_parm.sta_mac = _node_info.mac;
}
else{
backhaul_parm.css = "wl_5g";
backhaul_parm.band_text = "Wireless - 5GHz";
var papObj = aimesh_data.cfg_clientlist.filter(function(item, index, array){
return (item.ap5g == _node_info.pap5g || item.ap5g1 == _node_info.pap5g);
})[0];
if(papObj != undefined)
backhaul_parm.mac = papObj.mac;
if(_node_info.pap5g_ssid != undefined)
backhaul_parm.ssid = _node_info.pap5g_ssid;
backhaul_parm.band = "5G";
if(_node_info.band_num != undefined && _node_info.band_num == "3" && re_path == "8")//for triband(band_num) and 5G-2(re_path=8)
backhaul_parm.band = "5G1";
backhaul_parm.sta_mac = _node_info.sta5g;
}
var set_backhaul_data = function(_obj){
_obj.find("#backhaul_connect_title").removeClass().addClass("connect_title horizontal_line");
_obj.find("#backhaul_connect_title").html(backhaul_parm.band_text);
_obj.find("#backhaul_mac").html(backhaul_parm.mac);
if(re_path == "1" || re_path == "16" || re_path == "32" || re_path == "64" || re_path <= 0){
_obj.find(".wired_hide").hide();
_obj.find("#backhaul_mac_title").html("MAC address");
}
else{
_obj.find(".wired_hide").show();
_obj.find("#backhaul_mac_title").html("MAC (BSSID)");
if(backhaul_parm.ssid != ""){
_obj.find("#backhaul_ssid").html(htmlEnDeCode.htmlEncode(backhaul_parm.ssid));
_obj.find(".bubble_icon").hide();
}
else{
_obj.find("#backhaul_ssid").html("N/A");
_obj.find(".bubble_icon").parent().find(".hover_pop_hint_bg").remove();
var hint_parm = {
"text": "Information unavailable. Please update your router's firmware to the latest version.",
"css": "ssid_icon"
};
_obj.find(".bubble_icon").removeClass("hover_pop_hint").addClass("hover_pop_hint");
_obj.find(".bubble_icon").after(gen_hint_component(hint_parm));
_obj.find(".bubble_icon").css("display", "inline-block");
}
}
if(conndiag_support){
var set_backhaul_traffic = function(_data){
var traffic_data_rate = "";
_obj.find(".conndiag_data").show();
if(re_path == "1" || re_path == "16" || re_path == "32" || re_path == "64" || re_path <= 0){
traffic_data_rate = diagnosticApi.get_ethinfo_traffic(backhaul_parm.sta_mac, "BH", _node_info.online, _data, backhaul_parm.band);
if(backhaul_parm.band == "plc"){
_obj.find(".phy_rate_bg").show();
_obj.find("#phy_rate_tx").html(traffic_data_rate.phy.tx);
_obj.find("#phy_rate_rx").html(traffic_data_rate.phy.rx);
}
else
_obj.find(".phy_rate_bg").hide();
}
else{
traffic_data_rate = diagnosticApi.get_backhaul_traffic(backhaul_parm.mac, backhaul_parm.band, backhaul_parm.sta_mac, _node_info.online, _data);
_obj.find("#phy_rate_tx").html(traffic_data_rate.phy.tx);
_obj.find("#phy_rate_rx").html(traffic_data_rate.phy.rx);
}
var data_rate_cur_tx = diagnosticApi.transform_unit(traffic_data_rate.data.tx);
_obj.find("#data_rate_cur_tx").html(data_rate_cur_tx.rate);
_obj.find("#data_rate_cur_tx").next(".transmit_unit").html(data_rate_cur_tx.unit);
var data_rate_avg_tx = diagnosticApi.transform_unit(traffic_data_rate.data.avg_tx);
_obj.find("#data_rate_avg_tx").html(data_rate_avg_tx.rate);
_obj.find("#data_rate_avg_tx").next(".transmit_unit").html(data_rate_avg_tx.unit);
var data_rate_cur_rx = diagnosticApi.transform_unit(traffic_data_rate.data.rx);
_obj.find("#data_rate_cur_rx").html(data_rate_cur_rx.rate);
_obj.find("#data_rate_cur_rx").next(".transmit_unit").html(data_rate_cur_rx.unit);
var data_rate_avg_rx = diagnosticApi.transform_unit(traffic_data_rate.data.avg_rx);
_obj.find("#data_rate_avg_rx").html(data_rate_avg_rx.rate);
_obj.find("#data_rate_avg_rx").next(".transmit_unit").html(data_rate_avg_rx.unit);
};
if(re_path == "1" || re_path == "16" || re_path == "32" || re_path == "64" || re_path <= 0)
diagnosticApi.get_DB(backhaul_parm.sta_mac, "", "", "ethinfo", "BH", set_backhaul_traffic);
else
diagnosticApi.get_DB(backhaul_parm.mac, backhaul_parm.sta_mac, "", "backhaul", "", set_backhaul_traffic);
}
else
_obj.find(".conndiag_data").hide();
}
var $backhaul_obj = $("#network_block .backhaul_content .card_block_bg.backhaul");
if($backhaul_obj.length > 0)
set_backhaul_data($backhaul_obj);
else{
$("#network_block .backhaul_content").load("/aimesh/aimesh_backhaul.html", function(){
set_backhaul_data($(this));
});
}
}
function network_set_fronthaul_info(_node_info){
var set_fronthaul_data_wired = function(_obj){
_obj.find("#fronthaul_connect_title").removeClass().addClass("connect_title horizontal_line");
_obj.find("#fronthaul_connect_title").html("Ethernet");
_obj.find(".wired_hide").hide();
_obj.find("#fronthaul_mac").html(_node_info.mac);
if(conndiag_support){
var set_fronthaul_traffic_wired = function(_data){
_obj.find(".conndiag_data").show();
_obj.find(".wired_hide").hide();
var traffic_data_rate = diagnosticApi.get_ethinfo_traffic(_node_info.mac, "FH", _node_info.online, _data);
var data_rate_cur_tx = diagnosticApi.transform_unit(traffic_data_rate.data.tx);
_obj.find("#data_rate_cur_tx").html(data_rate_cur_tx.rate);
_obj.find("#data_rate_cur_tx").next(".transmit_unit").html(data_rate_cur_tx.unit);
var data_rate_avg_tx = diagnosticApi.transform_unit(traffic_data_rate.data.avg_tx);
_obj.find("#data_rate_avg_tx").html(data_rate_avg_tx.rate);
_obj.find("#data_rate_avg_tx").next(".transmit_unit").html(data_rate_avg_tx.unit);
var data_rate_cur_rx = diagnosticApi.transform_unit(traffic_data_rate.data.rx);
_obj.find("#data_rate_cur_rx").html(data_rate_cur_rx.rate);
_obj.find("#data_rate_cur_rx").next(".transmit_unit").html(data_rate_cur_rx.unit);
var data_rate_avg_rx = diagnosticApi.transform_unit(traffic_data_rate.data.avg_rx);
_obj.find("#data_rate_avg_rx").html(data_rate_avg_rx.rate);
_obj.find("#data_rate_avg_rx").next(".transmit_unit").html(data_rate_avg_rx.unit);
};
diagnosticApi.get_DB(_node_info.mac, "", "", "ethinfo", "FH", set_fronthaul_traffic_wired);
}
else
_obj.find(".conndiag_data").hide();
};
var $fronthaul_wired_obj = $("#network_block .fronthaul_content #fronthaul_wired");
if($fronthaul_wired_obj.length > 0)
set_fronthaul_data_wired($fronthaul_wired_obj);
else{
var $fronthaulBg = $("<div>");
$fronthaulBg.addClass("fronthaul_bg");
$fronthaulBg.attr("id","fronthaul_wired");
$fronthaulBg.load("/aimesh/aimesh_fronthaul.html", function(){
set_fronthaul_data_wired($(this));
});
$("#network_block .fronthaul_content").append($fronthaulBg);
}
var cfg_clientlist_ap_list = ["ap2g", "ap5g", "ap5g1", "ap6g"];
var ap_info_list = [];
var ap_list_idx = 0;
var isReNode = (_node_info.mac != cap_mac) ? true : false;
var wifi_radio_control = [];
if(isReNode)
wifi_radio_control = manage_get_wifi_radio_control(_node_info, select_node_capability);
var band_info = "";
if(_node_info.band_info != undefined){
band_info = JSON.parse(JSON.stringify(_node_info.band_info));
$.each(band_info, function(index, item){
switch(index){
case "0":
item.ap_name = "ap2g";
break;
case "1":
item.ap_name = "ap5g";
break;
case "2":
item.ap_name = "ap5g";
break;
case "3":
item.ap_name = "ap5g1";
break;
case "4":
item.ap_name = "ap6g";
break;
}
});
}
cfg_clientlist_ap_list.forEach(function(item, index, array){
var specific_data = "";
if(wifi_radio_control.length > 0){
specific_data = wifi_radio_control.filter(function(wl_item){
return (wl_item.ap_name == item);
})[0];
}
else{
specific_data = _node_info[item];
}
if(specific_data == "" || specific_data == undefined)
$("#network_block .fronthaul_content").find("#fronthaul_wl_" + item + "").remove();
else{
var ap_info = {"name":"", "mac":"", "ssid":"", "type":"", "is_dwb":false, "radio_on":false};
ap_info["name"] = item;
ap_info["mac"] = function(){
var mac = "";
if(_node_info[item + "_fh"] != undefined && _node_info[item + "_fh"] != "")
mac = _node_info[item + "_fh"];
else
mac = _node_info[item];
return mac;
}();
ap_info["type"] = item.substr(2,2);
ap_info["ssid"] = function(){
var ssid = "";
if(_node_info[item + "_ssid_fh"] != undefined && _node_info[item + "_ssid_fh"] != "")
ssid = _node_info[item + "_ssid_fh"];
else if(_node_info[item + "_ssid"] != undefined && _node_info[item + "_ssid"] != "")
ssid = _node_info[item + "_ssid"];
return htmlEnDeCode.htmlEncode(ssid);
}();
ap_info["is_dwb"] = function(){
var result = false;
if(dwb_info.mode == "1"){
var cur_ap_unit = "";
$.each(band_info, function(band_idx, band_item){
if(band_item.ap_name == item){
cur_ap_unit = band_item.unit;
return false;
}
});
if(cur_ap_unit === ""){
cur_ap_unit = ap_list_idx;
}
if(cur_ap_unit == dwb_info.band){
var wl_closed = httpApi.nvramGet(["wl" + dwb_info.band + "_closed"])["wl" + dwb_info.band + "_closed"];
if(isSupport("amas_fronthaul_network")){
var fh_ap_enabled = httpApi.nvramGet(["fh_ap_enabled"]).fh_ap_enabled;
if(fh_ap_enabled == "0"){
if(wl_closed == "1")
result = true;
}
}
else{
if(wl_closed == "1")
result = true;
}
}
}
return result;
}();
ap_info["radio_on"] = function(){
if(specific_data.value != undefined)
return (specific_data.value == "1") ? true : false;
else
return true;
}();
ap_info_list.push(ap_info);
ap_list_idx++;
}
});
var ap_current_band_count = {};
var ap_band_total_count = {};
$.each(ap_info_list, function(index, value){
ap_band_total_count[value["type"]] = (ap_band_total_count[value["type"]] || 0) + 1;
});
var set_fronthaul_data_wl = function(_obj, _ap_info){
_obj.find("#fronthaul_connect_title").removeClass().addClass("connect_title horizontal_line");
var type = _ap_info.type;
var band_text = "Wireless - " + ((type.substr(0,1) == "2") ? "2.4" : type.substr(0,1)) + " GHz";
ap_current_band_count[type] = (ap_current_band_count[type] || 0) + 1;
if(ap_band_total_count[type] > 1)
band_text += "-" + ap_current_band_count[type];
_obj.find("#fronthaul_connect_title").html(band_text);
if(_ap_info.radio_on){
_obj.find("#radio_info").hide();
_obj.find("#fronthaul_mac").html(_ap_info.mac);
if(_ap_info.ssid != ""){
_obj.find("#fronthaul_ssid").html(_ap_info.ssid);
_obj.find("#fronthaul_ssid").attr("title", _ap_info.ssid);
_obj.find(".bubble_icon").hide();
}
else{
_obj.find("#fronthaul_ssid").html("N/A");
_obj.find(".bubble_icon").parent().find(".hover_pop_hint_bg").remove();
var hint_parm = {
"text": "Information unavailable. Please update your router's firmware to the latest version.",
"css": "ssid_icon"
};
_obj.find(".bubble_icon").removeClass("hover_pop_hint").addClass("hover_pop_hint");
_obj.find(".bubble_icon").after(gen_hint_component(hint_parm));
_obj.find(".bubble_icon").css("display", "inline-block");
}
if(_ap_info.is_dwb){
_obj.find("#bh_info").show();
_obj.find("#fh_info").hide();
var dwb_hint = "* "+ band_text + ' is now used as dedicated WiFi backhaul under AiMesh mode. Please go to <span class="faq-link" onclick="parent.location.href=\'/Advanced_Wireless_Content.asp\'">here</span> for detailed wireless settings.';
_obj.find("#bh_info #dwb_hint").html(dwb_hint);
_obj.find("#bh_info #dwb_hint").find(".faq-link").removeAttr("onclick").click(function(e){
e = e || event;
e.stopPropagation();
change_wl_unit_status(dwb_info.band);
});
}
else{
_obj.find("#bh_info").hide();
_obj.find("#fh_info").show();
}
if(!conndiag_support)
_obj.find(".conndiag_data").hide();
}
else{
_obj.find("#radio_info").show();
_obj.find("#radio_info .faq-link").unbind("click").click(function(e){
closeAllSelect();
e = e || event;
e.stopPropagation();
control_category_block('manage');
if($("#manage_block").find(".manage_switch_wifi #switch_wifi").hasClass("down"))
$("#manage_block").find(".manage_switch_wifi #switch_wifi").click();
});
_obj.find("#bh_info, #fh_info").hide();
}
};
$.each(ap_info_list, function(index, value){
var ap_info = value;
var $fronthaul_wl_obj = $("#network_block .fronthaul_content").find("#fronthaul_wl_" + ap_info.name + "");
if($fronthaul_wl_obj.length > 0)
set_fronthaul_data_wl($fronthaul_wl_obj, ap_info);
else{
var $fronthaulBg = $("<div>");
$fronthaulBg.addClass("fronthaul_bg");
$fronthaulBg.attr({"id":"fronthaul_wl_" + ap_info.name + ""});
$fronthaulBg.load("/aimesh/aimesh_fronthaul.html", function(){
set_fronthaul_data_wl($(this), ap_info);
});
$("#network_block .fronthaul_content").append($fronthaulBg);
}
});
if(conndiag_support){
var set_fronthaul_traffic_wl = function(_data, item){
var band = item.substr(2).toUpperCase();
var traffic_data_rate = diagnosticApi.get_fronthaul_traffic(_node_info.mac, band, _node_info.online, _data);
var $fronthaulObj = $("#network_block .fronthaul_content").find("#fronthaul_wl_" + item + "");
$fronthaulObj.find(".conndiag_data").show();
var set_traffic_value = function(){
var data_rate_cur_tx = diagnosticApi.transform_unit(traffic_data_rate.data.tx);
$fronthaulObj.find("#data_rate_cur_tx").html(data_rate_cur_tx.rate);
$fronthaulObj.find("#data_rate_cur_tx").next(".transmit_unit").html(data_rate_cur_tx.unit);
var data_rate_avg_tx = diagnosticApi.transform_unit(traffic_data_rate.data.avg_tx);
$fronthaulObj.find("#data_rate_avg_tx").html(data_rate_avg_tx.rate);
$fronthaulObj.find("#data_rate_avg_tx").next(".transmit_unit").html(data_rate_avg_tx.unit);
var data_rate_cur_rx = diagnosticApi.transform_unit(traffic_data_rate.data.rx);
$fronthaulObj.find("#data_rate_cur_rx").html(data_rate_cur_rx.rate);
$fronthaulObj.find("#data_rate_cur_rx").next(".transmit_unit").html(data_rate_cur_rx.unit);
var data_rate_avg_rx = diagnosticApi.transform_unit(traffic_data_rate.data.avg_rx);
$fronthaulObj.find("#data_rate_avg_rx").html(data_rate_avg_rx.rate);
$fronthaulObj.find("#data_rate_avg_rx").next(".transmit_unit").html(data_rate_avg_rx.unit);
};
if($fronthaulObj.find(".conndiag_data").length != 0)
set_traffic_value();
else{
var count = 0;
var interval_check = setInterval(function(){
if($fronthaulObj.find(".conndiag_data").length != 0){
set_traffic_value();
clearInterval(interval_check);
}
else{
count++;
if(count == 10)
clearInterval(interval_check);
}
}, 50);
}
}
cfg_clientlist_ap_list.forEach(function(item, index, array){
if(_node_info[item] != "" && _node_info[item] != undefined)
diagnosticApi.get_DB(_node_info.mac, _node_info[item], item, "fronthaul", "", set_fronthaul_traffic_wl);
});
}
}
function display_manage_block(){
var remove_node_control = function(){
$("#manage_block").find(".manage_remove_node").show();
$("#manage_block").find(".manage_remove_node .trash_icon").unbind("click");
$("#manage_block").find(".manage_remove_node .trash_icon").click(function(e){
closeAllSelect();
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").empty();
$("#aimesh_hint_msg").append(popup_hint_api.get_component_text());
$("#aimesh_hint_msg").append(popup_hint_api.get_component_action());
var hint = "This node will be reset to its factory default settings and removed from your AiMesh system. Continue?";
if(specific_node_data.online == "0"){
hint += "<br><br>";
hint += $("<span>").addClass("text_emphasize").html("* Please manually reset the node you're going to remove from the system.")[0].outerHTML;
}
$("#aimesh_hint_msg .hint_text").html(hint);
$("#aimesh_hint_msg #action_canacl").show();
$("#aimesh_hint_msg #action_canacl").unbind("click");
$("#aimesh_hint_msg #action_canacl").click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").hide();
});
$("#aimesh_hint_msg #action_ok").show();
$("#aimesh_hint_msg #action_ok").unbind("click");
$("#aimesh_hint_msg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
httpApi.nvramSet({
"slave_mac" : specific_node_data.mac,
"action_mode": "reset_default"
});
$("#aimesh_hint_msg").hide();
jstree_select_cap(specific_node_data.mac);
});
$("#aimesh_hint_msg").show();
adjust_panel_block_top("aimesh_hint_msg", 100);
});
};
var specific_node_data = aimesh_data.cfg_clientlist.filter(function(item, index, _array){
return (item.mac == current_click_mac);
})[0];
if(specific_node_data != undefined){
$("#manage_block").show();
var isReNode = (current_click_mac != cap_mac) ? true : false;
var online = (specific_node_data.online == "1") ? true : false;
var re_path = (handle_re_path(specific_node_data.re_path) > 0) ? true : false;
if(isReNode){
if(online && re_path){
$("#manage_block").find(".manage_disconnected").hide();
var connection_priority = manage_get_connection_priority(specific_node_data);
if(connection_priority.support){
$("#manage_block").find(".manage_conn_priority").show();
var $conn_priority_select_obj = $("#manage_block").find(".manage_conn_priority #conn_priority_select");
$conn_priority_select_obj.children().remove().end();
var eap_flag = false;
var support_eth_num = 0;
var conn_priority_hint_array = {
"auto": {
"title":"Auto",
"desc":"The system will adapt the connection type between wired or wireless based on the current connection quality/status.",
"support":false
},
"eth": {
"title":"Ethernet first",
"desc":"The system will prioritize #CONNTYPE connection. It will switch to WiFi backhaul when #CONNTYPE connection is no longer available.".replace(/#CONNTYPE/g, "Ethernet"),
"support":false
},
"wifi": {
"title":"WiFi first",
"desc":"The system will always prioritize WiFi backhaul connection even when Ethernet backhaul is available.",
"support":false
},
"plc": {
"title":"Powerline first",
"desc":"The system will prioritize #CONNTYPE connection. It will switch to WiFi backhaul when #CONNTYPE connection is no longer available.".replace(/#CONNTYPE/g, "Powerline"),
"support":false
},
"moca": {
"title":"MoCA first",
"desc":"The system will prioritize #CONNTYPE connection. It will switch to WiFi backhaul when #CONNTYPE connection is no longer available.".replace(/#CONNTYPE/g, "MoCA Ports"),
"support":false
}
};
if(isSupport("amas_eap")){
var amas_eap_bhmode = httpApi.nvramGet(["amas_eap_bhmode"]).amas_eap_bhmode;
if(amas_eap_bhmode != "0" && amas_eap_bhmode != "")
eap_flag = true;
}
var option_array = gen_conn_priority_select_option(specific_node_data, eap_flag);
option_array.forEach(function(item, index, array) {
$conn_priority_select_obj.append($("<option></option>").attr({"value": item.value, "conn_type": item.conn_type}).text(item.text));
if(item.conn_type != "auto" && item.conn_type != "wifi")
support_eth_num++;
conn_priority_hint_array[item.conn_type].support = true;
});
if($conn_priority_select_obj.children("option[value="+connection_priority.value+"]").length > 0)
$conn_priority_select_obj.val(connection_priority.value);
else if(connection_priority.value != "3"){
if($conn_priority_select_obj.children("option[value=41]").length > 0)
$conn_priority_select_obj.val("41");
}
if($conn_priority_select_obj.val() == null)//avoiding some value do not exist at select option
$conn_priority_select_obj.val(3);
$conn_priority_select_obj.unbind("change");
$conn_priority_select_obj.change(function() {
var data = new Object();
data.amas_ethernet = $conn_priority_select_obj.val();
manage_set_config(data, specific_node_data.mac);
});
if(!select_node_capability.wans_cap_wan){
$conn_priority_select_obj.children("option[conn_type='eth']").remove();
$conn_priority_select_obj.val(3);
conn_priority_hint_array["eth"]["support"] = false;
}
$("#manage_block").find(".manage_conn_priority").find(".hover_pop_hint_bg").remove();
var conn_priority_hint = "";
$.each(conn_priority_hint_array, function( index, value ) {
if(value["support"]){
if(conn_priority_hint != "")
conn_priority_hint += "<div class='height_space'></div>";
conn_priority_hint += $("<span>").addClass("conn_priority_title").html(value["title"])[0].outerHTML;
conn_priority_hint += "<br>";
conn_priority_hint += $("<span>").addClass("conn_priority_content").html(value["desc"])[0].outerHTML;
}
});
conn_priority_hint += "<div class='height_space'></div>";
conn_priority_hint += $("<span>").addClass("conn_priority_content text_yellow").html("* Please make sure your uplink AP support the backhaul connection type you prefer to use. If the uplink AP does not support the connection type, you might encounter an unstable connection or even disconnection.")[0].outerHTML;
if(eap_flag) {
conn_priority_hint += "<div class='height_space'></div>";
conn_priority_hint += $("<span>").addClass("conn_priority_content text_yellow").html("* When Ethernet backhaul mode is enabled, the system will use only wired connection as Ethernet backhaul. You can choose auto (Ethernet-based) to use one of the WANs or the preferred WAN port.")[0].outerHTML;
if(support_eth_num <= "1") {//only one eth
$conn_priority_select_obj.attr("disabled", true);
$conn_priority_select_obj.children("option").removeAttr("selected").filter("[conn_type=eth]:first").prop("selected", true);
}
else
$conn_priority_select_obj.attr("disabled", false);
}
var hint_parm = {
"text": conn_priority_hint,
"css": "conn_priority_icon"
};
$("#manage_block").find(".manage_conn_priority #conn_priority_icon").removeClass("hover_pop_hint").addClass("hover_pop_hint conn_priority_icon");
$("#manage_block").find(".manage_conn_priority #conn_priority_icon").after(gen_hint_component(hint_parm));
}
else{
$("#manage_block").find(".manage_conn_priority #conn_priority_icon").removeClass("hover_pop_hint");
$("#manage_block").find(".manage_conn_priority").find(".hover_pop_hint_bg").remove();
$("#manage_block").find(".manage_conn_priority").hide();
}
if(select_node_capability.preferable_backhaul){
var preferable_backhaul_info = manage_get_preferable_backhaul(specific_node_data);
$(".preferable_backhaul_text").html(preferable_backhaul_info.text);
$("#manage_block").find(".manage_preferable_backhaul").show();
$("#manage_block").find(".manage_preferable_backhaul .preferable_backhaul_icon").unbind("click");
$("#manage_block").find(".manage_preferable_backhaul .preferable_backhaul_icon").click(function(e){
closeAllSelect();
e = e || event;
e.stopPropagation();
manage_set_preferable_backhaul(specific_node_data, preferable_backhaul_info);
});
$("#manage_block").find(".manage_preferable_backhaul").find(".hover_pop_hint_bg").remove();
var prefer_ap_hint = "";
prefer_ap_hint += $("<span>").addClass("prefer_ap_content").html("You can manually assign a Preferred WiFi Unlink AP based on real-world conditions or simply use Auto selection.")[0].outerHTML;
prefer_ap_hint += "<div class='height_space'></div>";
prefer_ap_hint += $("<span>").addClass("prefer_ap_content").html("* Please note that under the following conditions, Preferred WiFi Uplink AP settings will not be activated. The system will automatically connect to the AP with the strongest signal instead temporarily.")[0].outerHTML;
prefer_ap_hint += "<div class='height_space'></div>";
prefer_ap_hint += "<ul class='list_item'>";
prefer_ap_hint += "<li>Preferred WiFi Uplink AP is powered off or offline.</li>";
prefer_ap_hint += "<li>This node has been wired connected to another AP instead of the Preferred WiFi Uplink AP. To ensure high level of system stability, wired connection prioritizes over wireless connection.</li>";
prefer_ap_hint += "</ul>";
prefer_ap_hint += "<div class='height_space'></div>";
prefer_ap_hint += $("<span>").addClass("prefer_ap_content").html("Once the Preferred WiFi Uplink AP is ready, your settings will be fully adopted.")[0].outerHTML;
var hint_parm = {
"text": prefer_ap_hint,
"css": "prefer_ap_icon"
};
$("#manage_block").find(".manage_preferable_backhaul #prefer_ap_icon").removeClass("hover_pop_hint").addClass("hover_pop_hint prefer_ap_icon");
$("#manage_block").find(".manage_preferable_backhaul #prefer_ap_icon").after(gen_hint_component(hint_parm));
}
else{
$("#manage_block").find(".manage_preferable_backhaul #prefer_ap_icon").removeClass("hover_pop_hint");
$("#manage_block").find(".manage_preferable_backhaul").find(".hover_pop_hint_bg").remove();
$("#manage_block").find(".manage_preferable_backhaul").hide();
}
var lacp = manage_get_lacp(specific_node_data, select_node_capability);
if(lacp.support){
$("#manage_block").find(".manage_lacp").show();
$("#manage_block").find(".manage_lacp #lacp_select").val(lacp.value);
$("#manage_block").find(".manage_lacp #lacp_select").unbind("change");
$("#manage_block").find(".manage_lacp #lacp_select").change(function() {
var data = new Object();
data.lacp_enabled = $(this).val();
manage_set_config(data, specific_node_data.mac);
if($(this).val() == "1")
$("#manage_block").find(".manage_lacp #lacp_icon").show();
else
$("#manage_block").find(".manage_lacp #lacp_icon").hide();
});
$("#manage_block").find(".manage_lacp").find(".hover_pop_hint_bg").remove();
var hint_parm = {
"text": "Enable Bonding (802.3ad) support for your wired client and then connect it to your Router's LAN1 and LAN2 port.",
"css": "lacp_icon"
};
$("#manage_block").find(".manage_lacp #lacp_icon").removeClass("hover_pop_hint").addClass("hover_pop_hint");
$("#manage_block").find(".manage_lacp #lacp_icon").after(gen_hint_component(hint_parm));
if(lacp.value == "1")
$("#manage_block").find(".manage_lacp #lacp_icon").show();
else
$("#manage_block").find(".manage_lacp #lacp_icon").hide();
}
else{
$("#manage_block").find(".manage_lacp #lacp_icon").removeClass("hover_pop_hint");
$("#manage_block").find(".manage_lacp").find(".hover_pop_hint_bg").remove();
$("#manage_block").find(".manage_lacp").hide();
}
if(select_node_capability.usb){
$("#manage_block").find(".manage_usb_app").show();
$("#manage_block").find(".manage_usb_app #usb_app").unbind("click");
$("#manage_block").find(".manage_usb_app #usb_app").click(function(e){
closeAllSelect();
e = e || event;
e.stopPropagation();
var url = httpApi.aimesh_get_win_open_url(specific_node_data, "APP_Installation.asp");
var window_width = 780;
var window_height = 650;
var window_top = screen.availHeight / 2 - window_height / 2;
var window_left = screen.availWidth / 2 - window_width / 2;
window.open(url, '_new' ,'width=' + window_width + ',height=' + window_height + ', top=' + window_top + ',left=' + window_left + ',menubar=no,scrollbars=yes,toolbar=no,resizable=no,status=no,location=no');
});
}
else
$("#manage_block").find(".manage_usb_app").hide();
if(select_node_capability.switchctrl){
$("#manage_block").find(".manage_switch_ctrl").show();
$("#manage_block").find(".manage_switch_ctrl #switch_ctrl").unbind("click");
$("#manage_block").find(".manage_switch_ctrl #switch_ctrl").click(function(e){
closeAllSelect();
e = e || event;
e.stopPropagation();
var url = httpApi.aimesh_get_win_open_url(specific_node_data, "Advanced_SwitchCtrl_Content.asp");
var window_width = 780;
var window_height = 440;
var window_top = screen.availHeight / 2 - window_height / 2;
var window_left = screen.availWidth / 2 - window_width / 2;
window.open(url, '_new' ,'width=' + window_width + ',height=' + window_height + ', top=' + window_top + ',left=' + window_left + ',menubar=no,scrollbars=yes,toolbar=no,resizable=no,status=no,location=no');
});
}
else
$("#manage_block").find(".manage_switch_ctrl").hide();
if(select_node_capability.manual_reconn){
$("#manage_block").find(".manage_reconnect_node").show();
$("#manage_block").find(".manage_reconnect_node .reconnect_icon").unbind("click");
$("#manage_block").find(".manage_reconnect_node .reconnect_icon").click(function(e){
closeAllSelect();
e = e || event;
e.stopPropagation();
manage_set_reconnect_control(specific_node_data);
});
}
else
$("#manage_block").find(".manage_reconnect_node").hide();
if(select_node_capability.manual_reboot){
$("#manage_block").find(".manage_reboot_node").show();
$("#manage_block").find(".manage_reboot_node .reboot_icon").unbind("click");
$("#manage_block").find(".manage_reboot_node .reboot_icon").click(function(e){
closeAllSelect();
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").empty();
$("#aimesh_hint_msg").append(popup_hint_api.get_component_text());
$("#aimesh_hint_msg").append(popup_hint_api.get_component_action());
$("#aimesh_hint_msg .hint_text").html("Rebooting your router will cause all connected device to lose Internet connectivity. All devices will regain Internet connectivity after completing the reboot process. Continue?");
$("#aimesh_hint_msg #action_canacl").show();
$("#aimesh_hint_msg #action_canacl").unbind("click");
$("#aimesh_hint_msg #action_canacl").click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").hide();
});
$("#aimesh_hint_msg #action_ok").show();
$("#aimesh_hint_msg #action_ok").unbind("click");
$("#aimesh_hint_msg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
httpApi.nvramSet({
"device_list" : (specific_node_data.mac).toUpperCase(),
"action_mode": "device_reboot"
});
$("#aimesh_hint_msg").hide();
});
$("#aimesh_hint_msg").show();
adjust_panel_block_top("aimesh_hint_msg", 100);
});
}
else
$("#manage_block").find(".manage_reboot_node").hide();
remove_node_control();
var led_control = manage_get_led_control(specific_node_data, select_node_capability);
$("#manage_block").find(".manage_switch_led").hide();
$("#manage_block").find(".manage_slider_led").hide();
switch(led_control.support){
case "central_led":
var color_table = ["#c6dafc", "#7baaf7", "#4285f4", "#3367d6"];
$("#manage_block").find("#led_slider").slider({
orientation: "horizontal",
range: "min",
min: 1,
max: 4,
value: (led_control.value + 1),
slide: function(event, ui) {
$("#manage_block").find("#led_slider").find(".ui-slider-range").css("background-color", color_table[ui.value-1]);
},
stop: function(event, ui) {
var data = new Object();
data.bc_ledLv = (ui.value - 1);
manage_set_config(data, specific_node_data.mac);
}
});
$("#manage_block").find(".manage_slider_led").show();
break;
case "lp55xx_led":
case "ctrl_led":
var led_status = "off";
if(led_control.support == "lp55xx_led")
led_status = (led_control.value == 0) ? "on" : "off";
else if(led_control.support == "ctrl_led")
led_status = (led_control.value == 1) ? "on" : "off";
$("#manage_block").find(".manage_switch_led .switch").removeClass().addClass("switch");
$("#manage_block").find(".manage_switch_led .switch").addClass(led_status);
$("#manage_block").find(".manage_switch_led .switch").unbind("click");
$("#manage_block").find(".manage_switch_led .switch").click(function(){
$("#manage_block").find(".manage_switch_led .switch").toggleClass('off on');
var switch_status = $("#manage_block").find(".manage_switch_led .switch").hasClass("on");
if(switch_status){
var data = new Object();
if(led_control.support == "lp55xx_led"){
data.lp55xx_lp5523_user_enable = 0;
data.lp55xx_lp5523_user_col = 0;
data.lp55xx_lp5523_user_beh = 0;
}
else if(led_control.support == "ctrl_led")
data.led_val = 1;
manage_set_config(data, specific_node_data.mac);
}
else{
var data = new Object();
if(led_control.support == "lp55xx_led"){
data.lp55xx_lp5523_user_enable = 1;
data.lp55xx_lp5523_user_col = 101;
data.lp55xx_lp5523_user_beh = 300;
}
else if(led_control.support == "ctrl_led")
data.led_val = 0;
manage_set_config(data, specific_node_data.mac);
}
});
$("#manage_block").find(".manage_switch_led").show();
break;
}
var wifi_radio_control = manage_get_wifi_radio_control(specific_node_data, select_node_capability);
if(wifi_radio_control.length == 0)
$("#manage_block").find(".manage_switch_wifi").hide();
else {
if($("#manage_block").find(".manage_switch_wifi .manage_sub_item_bg").attr("current_mac") != current_click_mac){
$("#manage_block").find(".manage_switch_wifi .manage_sub_item_bg").hide();
$("#manage_block").find(".manage_switch_wifi #switch_wifi").unbind("click").removeClass("down up").addClass("down");
$("#manage_block").find(".manage_switch_wifi #switch_wifi").click(function(){
$("#manage_block").find(".manage_switch_wifi .manage_sub_item_bg").slideToggle();
$("#manage_block").find(".manage_switch_wifi #switch_wifi").toggleClass("down up");
});
}
$("#manage_block").find(".manage_switch_wifi").show();
$("#manage_block").find(".manage_switch_wifi .manage_sub_item_bg").empty().removeClass("loading").attr("current_mac", current_click_mac);
var wl_radio_enable_count = 0;
$.each(wifi_radio_control, function( index, value ) {
var item = value;
wl_radio_enable_count += ((item.value == 1) ? 1 : 0);
var $wifi_item_bg = $("<div>");
var $title = $("<div>");
$title.appendTo($wifi_item_bg);
$title.addClass("manage_common_title manage_common_separate_bg left").html($("<span>").addClass("wifi_title").html(item.text)[0].outerHTML);
var $setting_bg = $("<div>");
$setting_bg.appendTo($wifi_item_bg);
$setting_bg.addClass("manage_common_separate_bg right");
var $switch_ctl = $("<div>");
$switch_ctl.appendTo($setting_bg);
$switch_ctl.addClass("switch");
$("#manage_block").find(".manage_switch_wifi .manage_sub_item_bg").append($wifi_item_bg);
$switch_ctl.addClass(((item.value == 1) ? "on" : "off"));
$switch_ctl.unbind("click");
$switch_ctl.click(function(e){
closeAllSelect();
e = e || event;
e.stopPropagation();
var apply_rule = function(){
$switch_ctl.toggleClass('off on');
var data = new Object();
data["wl" + item.idx + "_radio"] = ($switch_ctl.hasClass("on") ? 1 : 0);
manage_set_config(data, specific_node_data.mac);
$title.find(".wifi_title").addClass("loading");
$("#manage_block").find(".manage_switch_wifi .manage_sub_item_bg").addClass("loading");
};
var switch_status = $switch_ctl.hasClass("on");
if(switch_status){
$("#aimesh_hint_msg").empty();
$("#aimesh_hint_msg").append(popup_hint_api.get_component_text());
$("#aimesh_hint_msg").append(popup_hint_api.get_component_action());
var hint = "If you disable Radio functionality, the connectivity of your AiMesh router(s) and end device(s) will be affected.";
if(wl_radio_enable_count == 1){
hint += "<br><br>";
hint += $("<span>").addClass("text_emphasize").html("To ensure the connectivity of your AiMesh system, please make sure you have connected this node to the uplink AP with Ethernet cable.")[0].outerHTML;
hint += "<br>";
hint += "Otherwise, your node(s) might lose its uplink connection.";
}
hint += "<br><br>";
hint += "Are you sure you want to continue?";
$("#aimesh_hint_msg .hint_text").html(hint);
$("#aimesh_hint_msg #action_canacl").show();
$("#aimesh_hint_msg #action_canacl").unbind("click");
$("#aimesh_hint_msg #action_canacl").click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").hide();
});
$("#aimesh_hint_msg #action_ok").show();
$("#aimesh_hint_msg #action_ok").unbind("click");
$("#aimesh_hint_msg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
apply_rule();
$("#aimesh_hint_msg").hide();
});
$("#aimesh_hint_msg").show();
adjust_panel_block_top("aimesh_hint_msg", 100);
}
else
apply_rule();
});
});
}
}
else{
$("#manage_block").find(".manage_disconnected").show();
$("#manage_block").find(".manage_function_item").hide();
remove_node_control();
}
}
else{
$("#manage_block").find(".manage_disconnected, .manage_function_item").hide();
if(isSupport("led_ctrl_cap")){
$("#manage_block").find(".manage_switch_led").show();
var led_status = (httpApi.nvramGet(["led_val"]).led_val == 1) ? "on" : "off";
$("#manage_block").find(".manage_switch_led .switch").removeClass().addClass("switch " + led_status + "")
.unbind("click").click(function(){
$("#manage_block").find(".manage_switch_led .switch").toggleClass('off on');
var switch_status = ($(this).hasClass("on")) ? "1" : "0";
httpApi.nvramSet({
"led_val": switch_status,
"rc_service": "ctrl_led",
"action_mode": "apply"
}, function(){
httpApi.nvramGet(["led_val"], true);
});
});
}
}
}
else
$("#manage_block").hide();
}
function manage_get_led_control(_node_info, _node_capability){
var result = {"support": 0, "value": 0};
if(_node_capability.central_led) {
result.support = "central_led";
if("config" in _node_info) {//led value
if("central_led" in _node_info.config) {
if("bc_ledLv" in _node_info.config.central_led)
result.value = parseInt(_node_info.config.central_led.bc_ledLv);
}
}
}
else if(_node_capability.lp55xx_led) {
result.support = "lp55xx_led";
if("lp55xx_led" in _node_info.config) {
if("lp55xx_lp5523_user_enable" in _node_info.config.lp55xx_led)
result.value = parseInt(_node_info.config.lp55xx_led.lp55xx_lp5523_user_enable);
}
}
else if(_node_capability.led_on_off) {
result.support = "ctrl_led";
if("ctrl_led" in _node_info.config) {
if("led_val" in _node_info.config.ctrl_led)
result.value = parseInt(_node_info.config.ctrl_led.led_val);
}
}
if(isNaN(result.value))
result.value = 0;
return result;
}
function manage_get_connection_priority(_node_info){
var result = {"support": 0, "value": 3};//3:auto,2:eth
if("config" in _node_info) {
if("backhalctrl" in _node_info.config) {
if("amas_ethernet" in _node_info.config.backhalctrl) {
result.support = 1;
result.value = _node_info.config.backhalctrl.amas_ethernet;
}
}
}
return result;
}
function manage_get_wifi_radio_control(_node_info, _node_capability){
var wifi_radio_attr = function(){
this.text = "";
this.value = 0;
this.idx = 0;
this.ap_name = "";
};
var result = [];
if(_node_info.band_info){
$.each(_node_info.band_info, function(index, value){
var wifi_radio_ctl_idx = "";
var wl_real_unit = value["unit"];
var wl_band_text = "";
var ap_name = "";
switch(index){
case "0":
wifi_radio_ctl_idx = "0";
wl_band_text = "2.4 GHz";
ap_name = "ap2g";
break;
case "1":
wifi_radio_ctl_idx = "1";
wl_band_text = "5 GHz";
ap_name = "ap5g";
break;
case "2":
wifi_radio_ctl_idx = "1";
wl_band_text = "5 GHz-1";
ap_name = "ap5g";
break;
case "3":
wifi_radio_ctl_idx = "2";
wl_band_text = "5 GHz-2";
ap_name = "ap5g1";
break;
case "4":
wifi_radio_ctl_idx = "3";
wl_band_text = "6 GHz";
ap_name = "ap6g";
break;
}
if(_node_capability["wifi_radio_" + wifi_radio_ctl_idx + ""]) {
if("wireless" in _node_info.config) {
if("wl" + wl_real_unit + "_radio" in _node_info.config.wireless) {
var wl_radio = parseInt(_node_info.config.wireless["wl" + wl_real_unit + "_radio"]);
if(isNaN(wl_radio))
wl_radio = 0;
var wifi_radio_obj = new wifi_radio_attr();
wifi_radio_obj.value = wl_radio;
wifi_radio_obj.idx = wl_real_unit;
wifi_radio_obj.text = wl_band_text;
wifi_radio_obj.ap_name = ap_name;
result.push(JSON.parse(JSON.stringify(wifi_radio_obj)));
}
}
}
});
}
else{
var cfg_clientlist_ap_list = ["ap2g", "ap5g", "ap5g1", "ap6g"];
var wl_if = [0, 1, 2, 3];
if(_node_capability.wifi_radio) {
var set_wl_if_obj = function(_wl_if){
if(_node_capability["wifi_radio_" + _wl_if + ""]) {
if("wireless" in _node_info.config) {
if("wl" + _wl_if + "_radio" in _node_info.config.wireless) {
var wl_radio = parseInt(_node_info.config.wireless["wl" + _wl_if + "_radio"]);
if(isNaN(wl_radio))
wl_radio = 0;
var wifi_radio_obj = new wifi_radio_attr();
wifi_radio_obj.value = wl_radio;
wifi_radio_obj.idx = _wl_if;
wifi_radio_obj.ap_name = cfg_clientlist_ap_list[_wl_if];
result.push(JSON.parse(JSON.stringify(wifi_radio_obj)));
}
}
}
};
$.each(wl_if, function( index, value ) {
set_wl_if_obj(value);
});
}
var ap_band_total_count = {};
var ap_info_list = [];
cfg_clientlist_ap_list.forEach(function(item, index, array){
if(_node_capability["wifi_radio_" + index + ""]){
var ap_info = {"type":""};
ap_info["type"] = item.substr(2,2);
ap_info_list.push(ap_info);
}
else if(_node_capability["wifi_radio_" + index + ""] == undefined){//if no capability 22
if(_node_info[item] != "" && _node_info[item] != undefined){
var ap_info = {"type":""};
ap_info["type"] = item.substr(2,2);
ap_info_list.push(ap_info);
}
}
});
$.each(ap_info_list, function(index, value){
ap_band_total_count[value["type"]] = (ap_band_total_count[value["type"]] || 0) + 1;
});
if(result.length > 0){
var wl_idx = 0;
$.each(ap_band_total_count, function(index, value){
var band = index;
var band_text = ((band.substr(0,1) == "2") ? "2.4" : band.substr(0,1)) + " GHz";
if(ap_band_total_count[band] > 1){
for(var i = 0; i < ap_band_total_count[band]; i += 1){
var band_idx = (i + 1);
if(result[wl_idx] != undefined)
result[wl_idx]["text"] = band_text + "-" + band_idx;
wl_idx++;
}
}
else{
if(result[wl_idx] != undefined)
result[wl_idx]["text"] = band_text;
wl_idx++;
}
});
}
}
return result;
}
var interval_reconnect = false;
var interval_opt_ADS = false;
var re_reconnect_flag = "";
function manage_set_reconnect_control(_node_info){
re_reconnect_flag = "";
clearInterval(interval_reconnect);
clearInterval(interval_opt_ADS);
var nvramSet_obj = {"action_mode": "re_reconnect"};
var check_format = false;
var never_ask = false;
var re_reconnect_mode = "";
var timeout = 5;
var count = 10;
var show_eth_backhaul_hint = false;
var show_hint = function(_hint){
$("#aimesh_hint_msg").empty();
$("#aimesh_hint_msg").append(popup_hint_api.get_component_text());
$("#aimesh_hint_msg").append(popup_hint_api.get_component_action());
$("#aimesh_hint_msg .hint_text").html(_hint);
$("#aimesh_hint_msg #action_canacl").hide();
$("#aimesh_hint_msg #action_ok").show();
$("#aimesh_hint_msg #action_ok").unbind("click");
$("#aimesh_hint_msg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").hide();
});
$("#aimesh_hint_msg").show();
adjust_panel_block_top("aimesh_hint_msg", 100);
};
if(aimesh_data.cfg_clientlist.length == "1"){
var hint = "This function optimizes your network only when there are node(s) existing and using wireless connection.";
show_hint(hint);
return false;
}
if(_node_info == "all"){
re_reconnect_flag = "all";
re_reconnect_mode = "all";
check_format = true;
if(cookie.get("AiMesh_never_ask_optimization") == "1")
never_ask = true;
show_eth_backhaul_hint = all_node_is_eth_backhaul;
}
else if(validator.mac_addr(_node_info.mac)){
re_reconnect_flag = _node_info.mac;
re_reconnect_mode = "node";
check_format = true;
nvramSet_obj.device_list = _node_info.mac.toUpperCase();
never_ask = true;
if(_node_info.re_path == "1" || _node_info.re_path == "16" || _node_info.re_path == "32" || _node_info.re_path == "64")
show_eth_backhaul_hint = true;
}
if(show_eth_backhaul_hint){
var hint = "Currently your AiMesh system is built with hardwired connection. This function helps to optimize your network only when using a wireless connection.";/* untranslated */
show_hint(hint);
re_reconnect_flag = "";
return false;
}
if(check_format){
var apply_and_loading = function(_second){
var opt_ADS_flag = "0";
httpApi.nvramSet(nvramSet_obj);
if(re_reconnect_mode == "all"){
if(isSupport("central_optmz")){
opt_ADS_flag = get_opt_status().opt_follow;
}
}
if(opt_ADS_flag == "2"){
_second = 1;
re_reconnect_flag = "";
}
showLoading();
var hint = "Your AiMesh system is optimizing. Each AiMesh node will reconnect in order. Please wait...";
if(re_reconnect_mode == "node")
hint = "Your #MODELNAME is reconnecting with an optimal path. Please wait...".replace("#MODELNAME", _node_info.ui_model_name);
$("#proceeding_main_txt").html(hint);
setTimeout(hideLoading, 1000*_second);
if(re_reconnect_mode == "all" && opt_ADS_flag == "2"){
interval_opt_ADS = setInterval(function(){
var opt_ADS_status = get_opt_status();
if(opt_ADS_status.stage == ""){
$("#opt_ADS_status_container").hide();
clearInterval(interval_opt_ADS);
jstree_refresh();
}
else{
$("#opt_ADS_status_container").show();
$("#opt_ADS_status_container #opt_ADS_status_stage").html(opt_ADS_status.stage);
$("#opt_ADS_status_container #opt_ADS_status_text").html(opt_ADS_status.text);
if(opt_ADS_status.ads_pair.length > 0){
var id = "topo_" + opt_ADS_status.ads_pair[0].mac.replace(/:/g, '-') + "_anchor";
$("#jstree .jstree-anchor").each(function(){
if($(this).find(".cssload-bellContainer").length > 0){
if($(this).attr("id") != id){
$(this).find(".cssload-bellContainer").empty();
}
}
});
var $node_icon_comp = $("#" + id + " .jstree-icon");
if($node_icon_comp.find(".cssload-bellContainer").length == 0){
$node_icon_comp.append(popup_hint_api.get_component_loading())
.find(".cssload-bellContainer").addClass("topology_node")
.find(".cssload-bell").addClass("topology_node");
}
}
else{
$("#jstree").find(".cssload-bellContainer").empty();
}
}
},1000);
}
else{
var time = 0;
setTimeout(function(){
jstree_refresh();
interval_reconnect = setInterval(function(){
if(time >= count){
re_reconnect_flag = "";
clearInterval(interval_reconnect);
}
jstree_refresh();
time++;
},5000);
}, 1000*_second);
}
};
if(never_ask)
apply_and_loading(timeout);
else{
$("#aimesh_hint_msg").empty();
$("#aimesh_hint_msg").append(popup_hint_api.get_component_text());
$("#aimesh_hint_msg").append(popup_hint_api.get_component_action());
var hint = "Your AiMesh system is going to be thoroughly optimized. In this meantime, all the AiMesh node(s) using wireless connection will temporarily lose connection and research for the best connection. Do you want to proceed?";
if(re_reconnect_mode == "node")
hint = "Your " + _node_info.ui_model_name + " is going to reconnect to your AiMesh system.";/* untranslated */
$("#aimesh_hint_msg .hint_text").append($("<div>").css("margin-bottom", "10px").html(hint));
var $never_ask_element = $("<div>");
$never_ask_element.append($("<input/>").attr({"type":"checkbox", "id":"never_ask_reconnect"}));
$never_ask_element.append($("<label>").attr({"for":"never_ask_reconnect"}).css({"top":"-2px", "position":"relative","font-size":"14px"}).html("Never ask again"));
$("#aimesh_hint_msg .hint_text").append($never_ask_element);
$("#aimesh_hint_msg #action_canacl").show();
$("#aimesh_hint_msg #action_canacl").unbind("click");
$("#aimesh_hint_msg #action_canacl").click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").hide();
re_reconnect_flag = "";
});
$("#aimesh_hint_msg #action_ok").show();
$("#aimesh_hint_msg #action_ok").unbind("click");
$("#aimesh_hint_msg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
if($("#aimesh_hint_msg").find("#never_ask_reconnect").prop("checked")){
if(re_reconnect_mode == "all")
cookie.set("AiMesh_never_ask_optimization", 1, 365);
else if(re_reconnect_mode == "node")
cookie.set("AiMesh_never_ask_reconnect_node", 1, 365);
}
apply_and_loading(timeout);
$("#aimesh_hint_msg").hide();
});
$("#aimesh_hint_msg").show();
adjust_panel_block_top("aimesh_hint_msg", 100);
}
}
}
function manage_get_bind_control(_node_capability, _isReNode){
var result = false;
if(_isReNode) {
if(_node_capability.manual_sta_binding != undefined)
result = (_node_capability.manual_sta_binding == undefined) ? false: _node_capability.manual_sta_binding;
}
else {
if(isSupport("sta_ap_bind"))
result = true;
}
return result;
}
function manage_get_lacp(_node_info, _node_capability){
var result = {"support": false, "value": 0};
var lacp = _node_capability.lacp;
if(lacp)
result.support = true;
if("config" in _node_info) {
if("link_aggregation" in _node_info.config) {
if("lacp_enabled" in _node_info.config.link_aggregation) {
result.value = parseInt(_node_info.config.link_aggregation.lacp_enabled);
}
}
}
if(isNaN(result.value))
result.value = 0;
return result;
}
function manage_set_config(_data, _nodeMac) {
httpApi.nvramSet({
"config" : JSON.stringify(_data),
"re_mac" : _nodeMac,
"action_mode": "config_changed"
}, function(){
setTimeout(function(){
jstree_refresh();
},1000);
}());
}
function manage_get_preferable_backhaul(_node_info){
var result = {"text": "Auto", "pref_mac": "", "pref_node_exist":false};
if("config" in _node_info) {
if("prefer_ap" in _node_info.config) {
if("amas_wlc_target_bssid" in _node_info.config.prefer_ap) {
result.pref_mac = _node_info.config.prefer_ap.amas_wlc_target_bssid.replace("<", "");
var specific_node_data = aimesh_data.cfg_clientlist.filter(function(item, index, _array){
return (item.mac == result.pref_mac);
})[0];
if(specific_node_data != undefined){
result.text = handle_ui_model_name(specific_node_data.model_name, specific_node_data.ui_model_name);
result.pref_node_exist = true;
}
}
}
}
return result;
}
function manage_set_preferable_backhaul(_node_info, _pref_info){
closeAllPopup();
$("#aimesh_hint_msg").empty();
$("#aimesh_hint_msg").append(popup_hint_api.get_component_text());
$("#aimesh_hint_msg").append(popup_hint_api.get_component_action());
var node_location_info = transform_location(_node_info.mac, _node_info);
var node_name_location = handle_ui_model_name(_node_info.model_name, _node_info.ui_model_name) + " (" + node_location_info.location_text + ")";
if(isSupport("amas_eap")){
var amas_eap_bhmode = httpApi.nvramGet(["amas_eap_bhmode"]).amas_eap_bhmode;
if(amas_eap_bhmode != "0" && amas_eap_bhmode != ""){
var hint = "Your #MODELNAME is connecting to the uplink AP with an ethernet backhaul.".replace("#MODELNAME", node_name_location) + "<br>To optimize your connection, Preferable Uplink AP rule will tempporarily disabled.This rule will be enabled automatically when using a wireless backhaul.";
$("#aimesh_hint_msg .hint_text").append($("<div>").addClass("notice_text").html(hint));
$("#aimesh_hint_msg").show();
$("#aimesh_hint_msg #action_canacl").hide();
$("#aimesh_hint_msg #action_ok").show();
$("#aimesh_hint_msg #action_ok").unbind("click");
$("#aimesh_hint_msg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").hide();
});
adjust_panel_block_top("aimesh_hint_msg", 100);
return;
}
}
var hint = "Select an uplink AP your #MODELNAME prefers to connect:".replace("#MODELNAME", node_name_location);
$("#aimesh_hint_msg .hint_text").append($("<div>").addClass("notice_text").html(hint));
if(_pref_info.pref_mac != "" && !_pref_info.pref_node_exist)
$("#aimesh_hint_msg .hint_text").append($("<div>").addClass("notice_text hint").html("* The AP selected as preferable backhaul has been removed from your AiMesh system."));
var $auto_info = $("<div>");
$auto_info.addClass("notice_text horizontal_line")
$auto_info.css("cursor", "pointer");
$auto_info.unbind("click");
$auto_info.click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg .hint_text .custom_radio_label").removeClass("checked");
$(this).find(".custom_radio_label").addClass("checked");
});
$auto_info.append( $("<span>").addClass("notice_text_blue model_info no_location").html("Auto"));
var $auto_check = $("<div>").addClass("custom_radio_bg no_location").append($("<span>").addClass("custom_radio_label"));
$auto_check.attr({"id":"auto"});
$auto_info.append($auto_check);
if(!_pref_info.pref_node_exist)
$auto_check.find(".custom_radio_label").addClass("checked");
$("#aimesh_hint_msg .hint_text").append($auto_info);
var gen_node_component = function(_each_node_info, _each_node_pref_info){
var node_location_info = transform_location(_each_node_info.mac, _each_node_info);
var $model_info = $("<div>");
$model_info.addClass("notice_text horizontal_line");
$model_info.css("cursor", "pointer");
$model_info.unbind("click");
$model_info.click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg .hint_text .custom_radio_label").removeClass("checked");
$(this).find(".custom_radio_label").addClass("checked");
});
var $model_name = $("<span>").addClass("notice_text_blue model_info").html(handle_ui_model_name(_each_node_info.model_name, _each_node_info.ui_model_name));
if(_each_node_info.online == "0")
$model_name.append($("<span>").addClass("model_info offline").html("(Offline)"));
$model_info.append($model_name);
$model_info.append("<br>");
var $model_location = $("<span>").addClass("notice_text_location model_info").html(node_location_info.location_text);
$model_info.append($model_location);
var $model_check = $("<div>").addClass("custom_radio_bg").append($("<span>").addClass("custom_radio_label"));
var id = "node_id_" + _each_node_info.mac.replace(/:/g, '-');
$model_check.attr({"id":id, "mac":_each_node_info.mac, "ap2g":_each_node_info.ap2g,"ap5g":_each_node_info.ap5g,"ap5g1":_each_node_info.ap5g1});
$model_info.append($model_check);
if(_each_node_pref_info.pref_node_exist && _each_node_pref_info.pref_mac == _each_node_info.mac)
$model_check.find(".custom_radio_label").addClass("checked");
$("#aimesh_hint_msg .hint_text").append($model_info);
};
var offline_node = [];
aimesh_data.cfg_clientlist.forEach(function(item, index, array){
if(item.mac == _node_info.mac)
return;
if(item.online == "0"){
offline_node.push(item);
return;
}
gen_node_component(item, _pref_info);
});
offline_node.forEach(function(item, index, array){
gen_node_component(item, _pref_info);
});
$("#aimesh_hint_msg #action_canacl").show();
$("#aimesh_hint_msg #action_canacl").unbind("click");
$("#aimesh_hint_msg #action_canacl").click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").hide();
});
$("#aimesh_hint_msg #action_ok").show();
$("#aimesh_hint_msg #action_ok").unbind("click");
$("#aimesh_hint_msg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
var $mask_bg = popup_hint_api.get_component_mask();
$mask_bg.append(popup_hint_api.get_component_loading());
$mask_bg.find(".cssload-bellContainer").addClass("center");
$("#aimesh_hint_msg").append($mask_bg);
var current_node_mac = (_node_info.mac).toUpperCase();
var target_mac = $("#aimesh_hint_msg .hint_text .custom_radio_label.checked").parent().attr('id').replace("node_id_", "").replace(/-/g, ':').toUpperCase();
var target_ap2g = "";
var target_ap5g = "";
var target_ap5g1 = "";
if(target_mac == "AUTO")
target_mac = "";
else{
target_ap2g = $("#aimesh_hint_msg .hint_text .custom_radio_label.checked").parent().attr('ap2g').toUpperCase();
target_ap5g = $("#aimesh_hint_msg .hint_text .custom_radio_label.checked").parent().attr('ap5g').toUpperCase();
target_ap5g1 = $("#aimesh_hint_msg .hint_text .custom_radio_label.checked").parent().attr('ap5g1').toUpperCase();
}
if(select_node_capability.prefer_node_apply){
httpApi.nvramSet({
"target_bssid" : target_mac,
"re_mac" : current_node_mac,
"action_mode": "prefer_node_apply"
}, function(){
setTimeout(function(){
jstree_refresh();
},1000);
}());
}
else{
var data = new Object();
data.amas_wlc_target_bssid = ((target_mac == "") ? "" : ("<" + target_mac));
data.amas_wlc0_target_bssid = ((target_ap2g == "") ? "" : ("<" + target_ap2g));
data.amas_wlc1_target_bssid = ((target_ap5g == "") ? "" : ("<" + target_ap5g));
data.amas_wlc2_target_bssid = ((target_ap5g1 == "") ? "" : ("<" + target_ap5g1));
manage_set_config(data, current_node_mac);
}
setTimeout(function(){
if($("#aimesh_hint_msg").css("display") == "none")
return false;
$("#aimesh_hint_msg").empty();
$("#aimesh_hint_msg").append(popup_hint_api.get_component_text());
$("#aimesh_hint_msg").append(popup_hint_api.get_component_action());
$("#aimesh_hint_msg .hint_text").append($("<div>").html("Complete!"));
if(target_mac == "")
$("#aimesh_hint_msg .hint_text").append($("<div>").html("The system will make an auto connection to any AP available."));
else{
var re = /#MODELNAME/g;
var str = "Your #MODELNAME and its end devices will lose connection temporarily. It takes a few seconds for the rule to be effective. Regardless of this rule, the system will make an auto connection to any AP available when #MODELNAME fails to connect to the preferred AP.";/* untranslated */
var hint = str.replace(re, node_name_location);
$("#aimesh_hint_msg .hint_text").append($("<div>").html(hint));
}
$("#aimesh_hint_msg #action_canacl").hide();
$("#aimesh_hint_msg #action_ok").show();
$("#aimesh_hint_msg #action_ok").unbind("click");
$("#aimesh_hint_msg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").hide();
});
}, 1000);
});
$("#aimesh_hint_msg").show();
adjust_panel_block_top("aimesh_hint_msg", 100);
}
var cloudRouterIconCheckCache = new Array();
function cloud_router_icon_set(_image_url){
$(".primary_info_bg").find(".model_icon").removeClass("web");
if(_image_url != ""){
$(".primary_info_bg").find(".model_icon").addClass("web");
$(".primary_info_bg").find(".model_icon").css("background-image", "url(" + _image_url + ")");
}
else
$(".primary_info_bg").find(".model_icon").css("background-image", "");
}
function cloud_router_icon_get(_model_info) {
var cloudModelName = "";
if(_model_info.cloudModelName != undefined && _model_info.cloudModelName != "")
cloudModelName = _model_info.cloudModelName;
else
cloudModelName = httpApi.transformCloudModelName(_model_info);
if(!cloudRouterIconCheckCache[cloudModelName]) {
httpApi.checkCloudModelIcon(
_model_info,
function(src){
cloudRouterIconCheckCache[cloudModelName] = src;
cloud_router_icon_set(src);
},
function(){
cloudRouterIconCheckCache[cloudModelName] = false;
cloud_router_icon_set("");
}
);
}
}
function set_primary_info(_node_info){
var model_name = _node_info.model_name;
var ui_model_name = _node_info.ui_model_name;
var mac = _node_info.mac;
var node_location_text = "Home";
var fwver = _node_info.fwver;
var newfwver = _node_info.newfwver;
var re_path = _node_info.re_path;
var alias = _node_info.alias;
var tcode = _node_info.tcode;
$(".primary_info_bg").find("#model_name").empty().append($("<span>").html(handle_ui_model_name(model_name, ui_model_name)));
if(node_not_support_feature[mac].length > 0) {
var $node_feature_notice = $("<span>").addClass("node_feature_notice hover_pop_hint").appendTo($(".primary_info_bg").find("#model_name"));
var hint = "This router does not support the following feature(s) temporarily. Some configurations might not work as expected. Please regularly check your firmware version is up-to-date.";
hint += "<ul class='list_item'>";
$.each(node_not_support_feature[mac], function( index, value ) {
hint += "<li>" + value + "</li>";
});
hint += "</ul>";
var hint_parm = {
"text": hint,
"css": "node_feature_notice"
};
$node_feature_notice.removeClass("hover_pop_hint").addClass("hover_pop_hint");
$node_feature_notice.after(gen_hint_component(hint_parm));
}
$(".primary_info_bg").find("#mac").html(mac);
$(".primary_info_bg").find(".fw_version_text").empty();
var $fw_version = $("<span>");
$fw_version.html(fwver.split('-')[0]);
$(".primary_info_bg").find(".fw_version_text").append($fw_version);
$fw_version.unbind("click");
$fw_version.click(function(){
parent.window.location.href = "/Advanced_FirmwareUpgrade_Content.asp";
});
if(newfwver != "" && fwver != newfwver){
var $fw_icon = $("<span>");
$fw_icon.addClass("bubble_icon warn_grey fw_icon hover_pop_hint");
$fw_icon.unbind("click");
$fw_icon.click(function(e){
e = e || event;
e.stopPropagation();
});
$(".primary_info_bg").find(".fw_version_text").append($fw_icon);
$(".primary_info_bg").find(".fw_version_text_bg").find(".hover_pop_hint_bg").remove();
var hint_parm = {
"text": "New firmware available.",
"css": "fw_icon"
};
$(".primary_info_bg").find(".fw_version_text_bg .fw_icon").after(gen_hint_component(hint_parm));
}
else
$(".primary_info_bg").find(".fw_version_text_bg").find(".hover_pop_hint_bg").remove();
var isReNode = (mac != cap_mac) ? true : false;
if(isReNode){
$(".primary_info_bg").find(".item_bg.signal").show();
var _signal_quality = get_connect_quality(_node_info);
var signal_quality_hint = "";
$(".primary_info_bg #signal_quality").html(_signal_quality.quality_text);
$(".primary_info_bg #signal_quality").attr("title", _signal_quality.quality_text);
$(".primary_info_bg #signal_quality").removeClass().addClass("signal_text_bg signal " + _signal_quality.css + "");
if(_signal_quality.quality == 0 || _signal_quality.quality == 1){
switch(_signal_quality.quality){
case 0 :
signal_quality_hint = "Your AiMesh node cannot connect to your uplink AiMesh device. Ensure that both devices have been powered on. If your node still fails to connect, power cycle your devices and move them closer to each other.";
break;
case 1 :
if(_signal_quality.type == "wireless")
signal_quality_hint = "The connection between your node and your uplink AiMesh device is weak. Please move your node and uplink AiMesh device closer to each other.<br>The connection between your node and your uplink AiMesh device can be improved. Please refer to the FAQ to improve your connection's quality.";
else
signal_quality_hint = "The connection between your node and your uplink AiMesh device can be improved. Please refer to the FAQ to improve your connection's quality.";
signal_quality_hint += "<br>";
signal_quality_hint += "<a id='signal_quality_faq' href='' target='_blank' class='text_link'>FAQ.</a>";
break;
}
$(".primary_info_bg .signal_icon").unbind("click");
$(".primary_info_bg .signal_icon").click(function(e){
closeAllSelect();
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").empty();
$("#aimesh_hint_msg").append(popup_hint_api.get_component_text());
$("#aimesh_hint_msg").append(popup_hint_api.get_component_action());
$("#aimesh_hint_msg .hint_text").html(signal_quality_hint).promise().done(function(){
$("#aimesh_hint_msg .hint_text #signal_quality_faq").attr("href", faq_href1);
});
$("#aimesh_hint_msg #action_canacl").hide();
$("#aimesh_hint_msg #action_ok").show();
$("#aimesh_hint_msg #action_ok").unbind("click");
$("#aimesh_hint_msg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").hide();
});
$("#aimesh_hint_msg").show();
adjust_panel_block_top("aimesh_hint_msg", 100);
});
$(".primary_info_bg .signal_hint_text .signal_icon").show();
}
else
$(".primary_info_bg .signal_hint_text .signal_icon").hide();
$(".primary_info_bg").find(".custom_select").show();
if("config" in _node_info) {
if("misc" in _node_info.config) {
if("cfg_alias" in _node_info.config.misc) {
if(_node_info.config.misc.cfg_alias != "")
node_location_text = _node_info.config.misc.cfg_alias;
}
}
}
set_custom_select_value(node_location_text);
}
else{
$(".primary_info_bg").find(".item_bg.signal").hide();
if(alias != mac)
node_location_text = alias;
set_custom_select_value(node_location_text);
}
if(_node_info.online == "1"){
$(".primary_info_bg").find(".custom_select .custom_select_selected").show();
$(".primary_info_bg").find(".custom_select .custom_pure_text").hide();
}
else{
$(".primary_info_bg").find(".custom_select .custom_select_selected").hide();
$(".primary_info_bg").find(".custom_select .custom_pure_text").show();
$(".primary_info_bg").find(".custom_select #input_location").attr("disabled", true);
}
}
function set_change_model_icon(_node_info){
var model_name = _node_info.model_name;
var $model_icon = $(".primary_info_bg").find(".model_icon");
if(multi_model_icon_array.hasOwnProperty(model_name)){
var mac = _node_info.mac;
var tcode = _node_info.tcode;
var cobrand = httpApi.aimesh_get_misc_info(_node_info).cobrand;
var model_icon_list = multi_model_icon_array[model_name];
$model_icon.attr("idx", 0);
var current_model_icon = _node_info.icon_model_name;
$.each(model_icon_list, function(index, value){
if(current_model_icon == value){
$model_icon.attr("idx", index);
return false;
}
});
$model_icon.find(".model_icon_exchange").show();
$model_icon.find(".model_icon_exchange").unbind("click").click(function(e){
e = e || event;
e.stopPropagation();
var next_idx = parseInt($model_icon.attr("idx")) + 1;
if(next_idx == model_icon_list.length)
next_idx = 0;
$.each(model_icon_list, function(index, value){
if(next_idx == index){
if(cloudRouterIconCheckCache[value] == undefined)
cloudRouterIconCheckCache[value] = false;
if(cloudRouterIconCheckCache[value])
cloud_router_icon_set(cloudRouterIconCheckCache[value]);
else{
var model_info = {"model_name": value, "tcode": tcode, "cobrand": cobrand, "icon_model_name": value};
model_info.cloudModelName = value;
cloud_router_icon_get(model_info);
}
$model_icon.attr("idx", index);
model_name = value;
return false;
}
});
var custom_clientlist = decodeURIComponent(httpApi.nvramCharToAscii(["custom_clientlist"]).custom_clientlist);
var originalCustomListArray = new Array();
var onEditClient = new Array();
originalCustomListArray = custom_clientlist.split('<');
onEditClient[0] = model_name;
onEditClient[1] = mac.toUpperCase();
onEditClient[2] = 0;
onEditClient[3] = 0;
onEditClient[4] = "";
onEditClient[5] = "";
for(var i = 0; i < originalCustomListArray.length; i += 1) {
if(originalCustomListArray[i].split('>')[1] != undefined) {
if(originalCustomListArray[i].split('>')[1].toUpperCase() == onEditClient[1].toUpperCase()){
onEditClient[4] = originalCustomListArray[i].split('>')[4]; // set back callback for ROG device
onEditClient[5] = originalCustomListArray[i].split('>')[5]; // set back keeparp for ROG device
var app_group_tag = originalCustomListArray[i].split('>')[6]; // for app group tag
if(typeof app_group_tag != "undefined") onEditClient[6] = app_group_tag;
var app_age_tag = originalCustomListArray[i].split('>')[7]; // for app age tag
if(typeof app_age_tag != "undefined") onEditClient[7] = app_age_tag;
originalCustomListArray.splice(i, 1); // remove the selected client from original list
}
}
}
originalCustomListArray.push(onEditClient.join('>'));
custom_clientlist = originalCustomListArray.join('<');
httpApi.nvramSet({
"custom_clientlist" : custom_clientlist,
"action_mode": "apply"
}, function(){
setTimeout(function(){
jstree_refresh();
},1000);
}());
});
}
else{
$model_icon.removeAttr("idx");
$model_icon.find(".model_icon_exchange").hide();
}
}
function update_model_icon(_node_info){
var model_name = _node_info.model_name;
var tcode = _node_info.tcode;
var cobrand = httpApi.aimesh_get_misc_info(_node_info).cobrand;
var icon_model_name = "";
if(_node_info.icon_model_name != undefined && _node_info.icon_model_name != "")
icon_model_name = _node_info.icon_model_name;
var model_info = {"model_name": model_name, "tcode": tcode, "cobrand": cobrand, "icon_model_name": icon_model_name};
var cloudModelName = httpApi.transformCloudModelName(model_info);
model_info.cloudModelName = cloudModelName;
if(cloudRouterIconCheckCache[cloudModelName] == undefined)
cloudRouterIconCheckCache[cloudModelName] = false;
if(cloudRouterIconCheckCache[cloudModelName])
cloud_router_icon_set(cloudRouterIconCheckCache[cloudModelName]);
else{
cloud_router_icon_set("");
setTimeout(function(){cloud_router_icon_get(model_info);}, 1000);
}
set_change_model_icon(_node_info);
}
var transform_band_index = function(_bandNum){
return ((Math.pow(2,_bandNum)) - 1).toString();
}
var transform_sta_bind_json_to_string = function(_sta_bind_json){
var result = "";
for(var node_mac in _sta_bind_json) {
var client_bind_list = _sta_bind_json[node_mac].client;
if(Object.keys(client_bind_list).length > 0){
result += "<";
result += node_mac;
result += ">";
result += _sta_bind_json[node_mac]["enable"];
result += ">";
var count = 0;
for(var client in client_bind_list){
if(count != 0)
result += "|";
result += client;
result += ",";
result += client_bind_list[client]["band_index"];
count++;
}
}
}
return result;
};
function set_cap_alias(_alias) {
httpApi.nvramSet({
"cfg_alias" : _alias,
"action_mode": "apply"
}, function(){
setTimeout(function(){
jstree_refresh();
},1000);
}());
}
function get_topology_data(){
var treeTopology = [];
if(aimesh_data.cfg_clientlist != undefined && aimesh_data.cfg_clientlist != ""){
aimesh_data.cfg_clientlist.forEach(function(item, index, array){
var id = "topo_" + item.mac.replace(/:/g, '-');
var parent = "";
var re_path = handle_re_path(item.re_path);
parent = (function(){
if(index == 0)
return "#";
else{
if(re_path <= 0)
return parent;
else if(re_path == 1 || re_path == 16 || re_path == 32 || re_path == 64){
var wired_mac = item.mac;
var papObj = aimesh_data.cfg_clientlist.filter(function(item, index, array){
return ($.inArray(wired_mac, item.wired_mac) != -1)
});
var lastPapObj = papObj[papObj.length - 1];
if(lastPapObj != undefined)
return lastPapObj.mac;
}
else if(re_path == 2){
var pap2g = item.pap2g;
var papObj = aimesh_data.cfg_clientlist.filter(function(item, index, array){
return item.ap2g == pap2g;
})[0];
if(papObj != undefined)
return papObj.mac;
}
else if(re_path == 128){
var pap6g = item.pap6g;
var papObj = aimesh_data.cfg_clientlist.filter(function(item, index, array){
return (item.ap6g == pap6g);
})[0];
if(papObj != undefined)
return papObj.mac;
}
else{
var pap5g = item.pap5g;
var papObj = aimesh_data.cfg_clientlist.filter(function(item, index, array){
return (item.ap5g == pap5g || item.ap5g1 == pap5g);
})[0];
if(papObj != undefined)
return papObj.mac;
}
}
})();
if(parent == undefined || parent == "")
parent = cap_mac;
if(parent != "#")
parent = "topo_" + parent.replace(/:/g, '-');;
var node_data = { "id" : id, "parent" : parent };
treeTopology.push(node_data);
});
}
return treeTopology;
}
function change_node(_node_info){
var isReNode = (_node_info.mac != cap_mac) ? true : false;
var hide_manage = true;
if(isReNode || isSupport("led_ctrl_cap"))
hide_manage = false;
if(hide_manage){
$("#manage").hide();
$(".category_bg").css({"width": "50%"});
}
else{
$("#manage").show();
$(".category_bg").css({"width": "33.3%"});
}
select_node_capability = httpApi.aimesh_get_node_capability(_node_info);
set_primary_info(_node_info);
if(hide_manage && (current_click_tab == "manage"))
current_click_tab = "client";
control_category_block(current_click_tab);
}
function jstree_re_draw_connect_line(){
var $jstree_leaves = $('#jstree').find(".jstree-node");
$jstree_leaves.each(function(index){
var $pre_node = $(this).prev();
if($pre_node.length > 0){
$pre_node.addClass($(this).attr("custom_connect_quality"));
$pre_node.addClass($(this).attr("custom_connect_type"));
}
});
}
function aimesh_introduction_control(){
var all_node = $('#jstree').jstree(true).get_json("#", {flat:true});
$(".aimesh_introduction").hide();
if(all_node.length < 2)
$(".aimesh_introduction").show();
}
function client_list_refresh(){
originData.fromNetworkmapd[0] = httpApi.hookGet("get_clientlist", true);
genClientList();
}
function jstree_refresh(){
all_node_is_eth_backhaul = true;
client_get_client_date();
$('#jstree').jstree(true).settings.core.data = get_topology_data();
$('#jstree').jstree(true).refresh();
$("#jstree").jstree("open_all");
jstree_re_draw_connect_line();
aimesh_introduction_control();
}
function jstree_select_cap(_reset_mac){
var count = 0;
var interval_check = setInterval(function(){
var get_cfg_clientlist = httpApi.hookGet("get_cfg_clientlist", true);
var specific_node_data = get_cfg_clientlist.filter(function(item, index, _array){
return (item.mac == _reset_mac);
})[0];
if(specific_node_data == undefined){
$("#jstree").jstree("deselect_all");
$('#jstree').jstree('select_node', "topo_" + cap_mac.replace(/:/g, '-'));
jstree_refresh();
clearInterval(interval_check);
}
else{
count++;
if(count == 10)
clearInterval(interval_check);
}
}, 1000);
}
var interval_tree_update = false;
var interval_tree_update_time = 1000*10;
var interval_tree_update_count = 0;
var interval_tree_update_maxi = 150;
var current_click_mac = "";
var current_click_tab = "client";
var current_client_click_type = "all";
var cap_mac = "";
var select_node_capability = {};
var node_not_support_feature = [];
var all_node_is_eth_backhaul = true;
var jstree_load_ready = false;
function initial_AiMesh(){
$("#opt_ADS_status_container").hide();
clearInterval(interval_tree_update);
aimesh_data.cfg_clientlist = httpApi.hookGet("get_cfg_clientlist");
var cap_obj = aimesh_data.cfg_clientlist[0];//cap
if(cap_obj != undefined){
gen_custom_select("Home");
current_click_mac = cap_obj.mac;
cap_mac = cap_obj.mac;
}
else
$(".aimesh_bg").hide();
$("body").unbind("click");
$("body").click(function() {
closeAllSelect(event);
closeAllPopup(event);
});
$("#jstree").jstree({
"core" : {'data' : get_topology_data()},
"plugins" : [ "noclose", "wholerow", "node_customize", "sort"],
'sort' : function(a, b) {// sort order online(wired/5G/2G), offline
var get_node_order = function(_node_id){
var node_mac = _node_id.replace("topo_", "").replace(/-/g, ':');
var specific_node_data = aimesh_data.cfg_clientlist.filter(function(item, index, _array){
return (item.mac == node_mac);
})[0];
var num = 0;//online+1, 2.4G+1, 5G+2, 6G+3, wired+4
var node_online = specific_node_data.online;
var re_path = handle_re_path(specific_node_data.re_path);
if((node_mac != cap_mac) && re_path <= 0)
node_online = "0";
if(specific_node_data != undefined){
if(node_online == "1"){//online
num += 1;
if(re_path <= 0)//not connect
num += 0;
else if(re_path == "1" || re_path == "16" || re_path == "32" || re_path == "64")//wired
num += 4;
else if(re_path == "2")//2.4G
num += 1;
else if(re_path == "128")//6G
num += 3;
else//5G
num += 2;
}
}
return num;
};
return (get_node_order(b) > get_node_order(a)) ? 1 : ((get_node_order(b) < get_node_order(a)) ? -1 : 0);
},
node_customize: {
default: function(el, node) {
var node_mac = node.id.replace("topo_", "").replace(/-/g, ':');
node_not_support_feature[node_mac] = [];
var specific_node_data = aimesh_data.cfg_clientlist.filter(function(item, index, _array){
return (item.mac == node_mac);
})[0];
var node_online = specific_node_data.online;
var re_path = handle_re_path(specific_node_data.re_path);
if((node_mac != cap_mac) && re_path <= 0)
node_online = "0";
var $node_icon = $(el).find(".jstree-icon.jstree-themeicon").eq(0);
$node_icon.removeClass().addClass("jstree-icon jstree-themeicon");
var $node_connect_type = $(el).find(".jstree-anchor").eq(0);
$node_connect_type.removeClass().addClass("jstree-anchor");
var _signal_quality = "";
if(node_online == "0"){
$node_icon.addClass("offline");//node circle icon
$node_connect_type.addClass("disconnected");//node connect line
$(el).attr("custom_connect_quality", "disconnected");//add custom attr for quality, used at re_draw_connect_line()
}
else{
_signal_quality = get_connect_quality(specific_node_data);
var quality_css = "great";
if(_signal_quality.quality > 1)
quality_css = "great";
else if(_signal_quality.quality == 1)
quality_css = "weak";
else
quality_css = "disconnected";
$node_connect_type.addClass(quality_css);//node connect line
$(el).attr("custom_connect_quality", quality_css);//add custom attr for quality, used at re_draw_connect_line()
}
if(re_path == "1" || re_path == "16" || re_path == "32" || re_path == "64"){//node connect type
$node_connect_type.addClass(_signal_quality.type);
$(el).attr("custom_connect_type", (_signal_quality.type));
}
else if(re_path == "2"){
$node_connect_type.addClass("wireless wl_2g");
$(el).attr("custom_connect_type", "wireless");
if(node.parent != "#")
all_node_is_eth_backhaul = false;
}
else if(re_path == "128"){
$node_connect_type.addClass("wireless wl_6g");
$(el).attr("custom_connect_type", "wireless");
if(node.parent != "#")
all_node_is_eth_backhaul = false;
}
else{
$node_connect_type.addClass("wireless wl_5g");
$(el).attr("custom_connect_type", "wireless");
if(node.parent != "#")
all_node_is_eth_backhaul = false;
}
var node_location_info = transform_location(node_mac, specific_node_data);
$node_icon.addClass("topology_icon");
$node_icon.addClass(node_location_info.location_active_css);//node location icon
if(node.parent != "#" && re_reconnect_flag != "" && node_online == "0" && (re_reconnect_flag == "all" || re_reconnect_flag == node_mac)){
$node_icon.append(popup_hint_api.get_component_loading());
$node_icon.find(".cssload-bellContainer").addClass("topology_node");
$node_icon.find(".cssload-bell").addClass("topology_node");
}
else
$node_icon.find(".cssload-bellContainer").empty();
$node_connect_type.css("margin-left", ( (($(el).find("[aria-level]").attr("aria-level")-1)*60) + "px") );//node margin-left
$(el).addClass("level_" + $(el).find("[aria-level]").attr("aria-level") + "");
if(node.parent == "#"){//cap
$node_connect_type.addClass("without-before-element");
$node_connect_type.addClass("without-after-element");
}
$(el).find(".jstree-default .jstree-node:before").css("left", ($(el).find(".jstree-anchor").css("margin-left") - 10));
var $node_info_bg = $("<div>");
$node_info_bg.addClass("topology_node_info");
var $model_name_bg = $("<div>");
$model_name_bg.appendTo($node_info_bg);
var $model_name = $("<span>");
$model_name.appendTo($model_name_bg);
$model_name.html(handle_ui_model_name(specific_node_data.model_name, specific_node_data.ui_model_name));
if(isSupport("WL_SCHED_V2") || isSupport("WL_SCHED_V3")) {
var node_capability = httpApi.aimesh_get_node_capability(specific_node_data);
if(!node_capability.sched_v2) {
var show_notice = false;
for(var i = 0; i < wl_info.wl_if_total; i += 1) {
var wl_timesched = httpApi.nvramGet(["wl" + i + "_timesched"])["wl" + i + "_timesched"];
if(wl_timesched == "1") {
show_notice = true;
break;
}
}
if(show_notice) {
node_not_support_feature[node_mac].push("Wireless scheduler");
$model_name.addClass("node_feature_notice");
}
}
}
if(isSupport("amas_eap")) {
var amas_eap_bhmode = httpApi.nvramGet(["amas_eap_bhmode"]).amas_eap_bhmode;
if(amas_eap_bhmode != "0" && amas_eap_bhmode != "") {
var node_capability = httpApi.aimesh_get_node_capability(specific_node_data);
if(!node_capability.ethernet_backhaul_mode) {
node_not_support_feature[node_mac].push("Ethernet Backhaul Mode");
$model_name.addClass("node_feature_notice");
}
}
}
var $location_bg = $("<div>");
$location_bg.appendTo($node_info_bg);
$location_bg.html(htmlEnDeCode.htmlEncode(node_location_info.location_text));
if($(el).attr('aria-level') > 3)
$location_bg.css("width", "120px");
var $client_num_bg = $("<div>");
$client_num_bg.appendTo($node_info_bg);
var $client_title = $("<span>");
$client_title.appendTo($client_num_bg);
$client_title.html("Clients");
var $client_num = $("<span>");
var node_client_list = ciient_get_specific_client_list("all", specific_node_data.mac);
$client_num.html(node_client_list.online);
if(node_client_list.bind_notice)
$client_num.addClass("bind_notice");
$client_num.appendTo($client_num_bg);
$node_icon.after($node_info_bg);
}
}
});
$('#jstree').on("select_node.jstree", function (e, data) {
var node_mac = data.node.id.replace("topo_", "").replace(/-/g, ':');
current_click_mac = node_mac;
var specific_node_data = aimesh_data.cfg_clientlist.filter(function(item, index, _array){
return (item.mac == current_click_mac);
})[0];
if(specific_node_data != undefined){
change_node(specific_node_data);
if(jstree_load_ready){
update_model_icon(specific_node_data);
}
}
});
$('#jstree').on("ready.jstree", function(e, data) {
$("#jstree").jstree("open_all");
jstree_re_draw_connect_line();
aimesh_introduction_control();
jstree_load_ready = true;
$('#jstree').jstree('select_node', "topo_" + current_click_mac.replace(/:/g, '-'));
setTimeout(function() {
client_get_client_date();
$('#jstree').jstree().refresh();
$("#jstree").jstree("open_all");
jstree_re_draw_connect_line();
}, 150);
setTimeout(function() {
httpApi.nvramSet({"action_mode": "firmware_check"});
}, 5000);
});
$(".connect_line_info_icon").unbind("click");
$(".connect_line_info_icon").click(function(e){
closeAllSelect();
e = e || event;
e.stopPropagation();
var $connect_line_info_bg = $("<div>");
$connect_line_info_bg.addClass("connect_line_info_bg");
var gen_line_info = function(_type, _quality, _text){
var $content_bg = $("<div>");
var $icon = $("<div>");
$icon.addClass("connect_line").addClass(_type).addClass(_quality);
$content_bg.append($icon);
var $text = $("<div>");
$text.html(_text);
$content_bg.append($text);
return $content_bg;
};
$connect_line_info_bg.append(gen_line_info("wired", "great", "Wired connection with great connection quality"));
$connect_line_info_bg.append(gen_line_info("wired", "weak", "Wired connection with normal connection quality"));
$connect_line_info_bg.append(gen_line_info("wireless", "great", "Wireless connection with great signal quality"));
$connect_line_info_bg.append(gen_line_info("wireless", "weak", "Wireless connection with weak signal quality"));
$connect_line_info_bg.append(gen_line_info("plc", "great", "Powerline connection with good signal quality"));
$connect_line_info_bg.append(gen_line_info("plc", "weak", "Powerline connection with weak signal quality"));
$connect_line_info_bg.append(gen_line_info("moca", "great", "MoCA connection with good signal quality"));/* untranslated */
$connect_line_info_bg.append(gen_line_info("moca", "weak", "MoCA connection with weak signal quality"));/* untranslated */
$connect_line_info_bg.append(gen_line_info("", "disconnected", "Disconnected"));
var $faq = $("<div>");
$faq.addClass("faq_bg");
var faq_text = "For more detailed information regarding the new AiMesh GUI, please refer to this FAQ.";
faq_text += "<br>";
faq_text += "<a id='connect_line_info_faq' href='' target='_blank' class='text_link'>FAQ.</a>";
$faq.html(faq_text);
$connect_line_info_bg.append($faq);
$("#aimesh_hint_msg").empty().append(popup_hint_api.get_component_text()).append(popup_hint_api.get_component_action());
$("#aimesh_hint_msg .hint_text").html($connect_line_info_bg).promise().done(function(){
$("#aimesh_hint_msg .hint_text #connect_line_info_faq").attr("href", faq_href2);
});
$("#aimesh_hint_msg #action_canacl").hide();
$("#aimesh_hint_msg #action_ok").show().unbind("click").click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").hide();
});
$("#aimesh_hint_msg").show();
adjust_panel_block_top("aimesh_hint_msg", 100);
});
interval_tree_update = setInterval(function(){
interval_tree_update_count++;
if(interval_tree_update_count >= interval_tree_update_maxi)//release the memory of browser
location.reload(true);
if(re_reconnect_flag == "" && ($("#opt_ADS_status_container").css("display") == "none"))
jstree_refresh();
}, interval_tree_update_time);
if(isSupport("re_reconnect"))
$("#optimization_btn").show();
else
$("#optimization_btn").hide();
}
var pop_win;
function add_node(){
var popup_onboarding = function(){
var cfg_re_maxnum = parseInt(get_onboardingstatus.cfg_re_maxnum);
var cfg_recount = parseInt(get_onboardingstatus.cfg_recount);
if(cfg_recount >= cfg_re_maxnum){
event.stopPropagation();
$("#aimesh_hint_msg").empty();
$("#aimesh_hint_msg").append(popup_hint_api.get_component_text());
$("#aimesh_hint_msg").append(popup_hint_api.get_component_action());
var hint = "";
hint += "Unable to add any nodes into the AiMesh system!";
hint += "<br>";
hint += "The limit on the number of AiMesh nodes is #RE_MAXNUM. Currently your system has reached the maximum.".replace("#RE_MAXNUM", cfg_re_maxnum);
hint += "<br>";
hint += "If you want to add a new node, please remove one of the nodes in the current system and try again later.";
$("#aimesh_hint_msg .hint_text").html(hint);
$("#aimesh_hint_msg #action_canacl").hide();
$("#aimesh_hint_msg #action_ok").show();
$("#aimesh_hint_msg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
$("#aimesh_hint_msg").hide();
});
$("#aimesh_hint_msg").show();
adjust_panel_block_top("aimesh_hint_msg", 100);
}
else{
if(get_onboardingstatus.cfg_obstatus == "1")
httpApi.nvramSet({"action_mode": "onboarding"});
if(based_modelid == "DSL-AC68U" || based_modelid == "DSL-AX82U")
location.href = "/cfg_onboarding.cgi?flag=AMesh";
else{
pop_win = window.open("/QIS_wizard.htm?flag=amas_addNode", "_new", "toolbar=no,location=no,menubar=no,status=no,scrollbars=yes,resizable=yes");
pop_win.moveTo(0, 0);
pop_win.resizeTo(screen.width, screen.height);
}
}
};
var get_onboardingstatus = httpApi.hookGet("get_onboardingstatus", true);
if(get_onboardingstatus.cfg_ready != "1"){
alert("Initializing, please wait");
return false;
}
popup_onboarding();
}
function child_window_callback(){
pop_win.close();
jstree_refresh();
}
function gen_hint_component(_parm){
var $hint_bg = $("<div>");
$hint_bg.addClass("hover_pop_hint_bg");
$hint_bg.addClass(_parm.css);
$hint_bg.html(_parm.text);
return $hint_bg ;
}
function handle_ui_model_name(_model_name, _ui_model_name){
var result = "";
if(_ui_model_name == undefined || _ui_model_name == "")
result = _model_name;
else
result = _ui_model_name;
return result;
}
function optimization_node(){
var e = event;
event.stopPropagation();
manage_set_reconnect_control("all");
}
function transform_location(_nodeMac, _node_info){
var result = {"location_text":"Home", "location_active_css":"Home"};
var node_location_text = "Home";
var isReNode = (_nodeMac != cap_mac) ? true : false;
if(isReNode){
if("config" in _node_info) {
if("misc" in _node_info.config) {
if("cfg_alias" in _node_info.config.misc) {
if(_node_info.config.misc.cfg_alias != "")
node_location_text = _node_info.config.misc.cfg_alias;
}
}
}
}
else{
var alias = _node_info.alias;
if(alias != _nodeMac)
node_location_text = alias;
}
var specific_location = aimesh_location_arr.filter(function(item, index, _array){
return (item.value == node_location_text);
})[0];
if(specific_location != undefined){
result.location_active_css = specific_location.value.replace(/\s/g,'_');
result.location_text = specific_location.text;
}
else{
result.location_active_css = "Custom";
result.location_text = node_location_text;
}
return result;
}
var setSTABindAttr = function(){
this.enable = "0";
this.client = {};
};
var setSTAClientBindAttr = function(){
this.band_index = "0";
};
function gen_sta_binding_list_json(){
var sta_bind_json = {};
if(isSupport("force_roaming") && isSupport("sta_ap_bind")){
var sta_binding_list = decodeURIComponent(httpApi.nvramCharToAscii(["sta_binding_list"], true).sta_binding_list);
var each_node_rule = sta_binding_list.split("<");
$.each(each_node_rule, function(index, value){
if(value != ""){
var node_client_rule = value.split(">");
var node_mac = "";
$.each(node_client_rule, function(index, value){
switch(index){
case 0://mac
node_mac = value;
sta_bind_json[node_mac] = new setSTABindAttr();
break;
case 1://enable
sta_bind_json[node_mac]["enable"] = value;
break;
case 2://client list
var each_client = value.split("|");
$.each(each_client, function(index, value){
var client_rule = value.split(",");
var client_mac = client_rule[0];
var band_index = client_rule[1];
sta_bind_json[node_mac]["client"][client_mac] = new setSTAClientBindAttr();
sta_bind_json[node_mac]["client"][client_mac]["band_index"] = band_index;
});
break;
}
});
}
});
}
return sta_bind_json;
}
function gen_conn_priority_select_option(_node_info, _eap_flag){
var option_array = [];
var option_attr = function(){
this.text = "";
this.value = "";
this.conn_type = "";
};
var gen_option_attr = function(_value, _text, _conn_type) {
var option = new option_attr();
option.value = _value;
option.text = _text;
option.conn_type = _conn_type;
return JSON.parse(JSON.stringify(option));
};
option_array.push(gen_option_attr("3", ((_eap_flag) ? "Auto (Ethernet-based)" : "Auto"), "auto"));
var port_mapping = [{value:"1", text:"WAN"}, {value:"2", text:"LAN"}];//Def
var interface_mapping = [{value:"1", text:"Ethernet"}, {value:"2", text:"WiFi"}, {value:"3", text:"Powerline"}, {value:"4", text:"MoCA"}];//Type
var eth_rate_mapping = [{value:"1", text:"10M"}, {value:"2", text:"100M"}, {value:"3", text:"1G"}, {value:"4", text:"2.5G"}, {value:"5", text:"5G"},
{value:"6", text:"10G base-T"}, {value:"7", text:"10G SFP+"}];//SubType
var wifi_rate_mapping = [{value:"1", text:"2.4GHz"}, {value:"2", text:"5GHz"}, {value:"3", text:"6GHz"}];//SubType
if("capability" in _node_info){
if("21" in _node_info.capability) {
var multiple_uplink_port = _node_info.capability["21"];
if(multiple_uplink_port["Ports"] != undefined) {
$.each(multiple_uplink_port["Ports"], function( index, value ){
var if_text = "";
var rate_text = "";
var conn_type = "";
var port_obj = value;
var port_idx = parseInt(port_obj.index);
var if_type = interface_mapping.filter(function(item, index, _array){
return (item.value == port_obj.Type);
})[0];
if(if_type != undefined){
var rate_type = "";
switch(if_type.value){
case "1":
var port_type = port_mapping.filter(function(item, index, _array){
return (item.value == port_obj.Def);
})[0];
if(port_type != undefined)
if_text = port_type.text;
rate_type = eth_rate_mapping.filter(function(item, index, _array){
return (item.value == port_obj.SubType);
})[0];
conn_type = "eth";
break;
case "2":
if_text = if_type.text;
rate_type = wifi_rate_mapping.filter(function(item, index, _array){
return (item.value == port_obj.SubType);
})[0];
conn_type = "wifi";
break;
case "3":
if_text = if_type.text;
conn_type = "plc";
break;
case "4":
if_text = if_type.text;
conn_type = "moca";
break;
}
if(rate_type != undefined && rate_type != "")
rate_text = rate_type.text;
}
var option_value = port_obj.amas_ethernet;
var conn_prio_type = rate_text;
if(conn_type == "wifi"){
if(port_idx >= 1){
conn_prio_type += "-" + (port_idx + 1);
}
else if(port_idx == 0){
if(rate_type.value == "2"){//5G
if(_node_info.capability["22"] != undefined){
var support_5G2 = (_node_info.capability["22"] & (1 << 2)) ? true : false;
if(support_5G2)
conn_prio_type += "-" + (port_idx + 1);//if support 5G-2, 5G need show 5G-1
}
}
}
conn_prio_type += " " + if_text;
}
else{
conn_prio_type += " " + if_text;
if(port_idx >= 1)
conn_prio_type += port_idx;
}
var option_text = (_eap_flag) ? "#CONNPRIOTYPE only" : "#CONNPRIOTYPE first";
option_text = option_text.replace("#CONNPRIOTYPE", conn_prio_type);
var option_conn_type = conn_type;
if(_eap_flag && conn_type == "wifi")
return true;
if(option_value == "" || option_text == "" || option_conn_type == "")
return true;
option_array.push(gen_option_attr(option_value, option_text, option_conn_type));
});
}
}
}
if(option_array.length == 1)
option_array.push(gen_option_attr("2", ((_eap_flag) ? "Ethernet only" : "Ethernet first"), "eth"));
return option_array;
}
function handle_re_path(_re_path){
var result = parseInt(_re_path);
return ((isNaN(result)) ? 0 : result);
}
var popup_hint_api = {
"get_component_text": function(){
return $("<div>").addClass("hint_text");
},
"get_component_action": function(){
var $action_bg = $("<div>").addClass("action_bg");
var $action_canacl = $("<input/>").attr({"id":"action_canacl", "type":"button", "value":"Cancel"}).addClass("button_gen");
var $action_ok = $("<input/>").attr({"id":"action_ok", "type":"button", "value":"OK"}).addClass("button_gen");
$action_bg.append($action_canacl).append($action_ok);
return $action_bg;
},
"get_component_loading": function(){
var loadContainer = $("<div>").addClass("cssload-bell");
for(var i=0; i<5; i++){
$("<div>")
.addClass("cssload-circle")
.append($("<div>").addClass("cssload-inner"))
.appendTo(loadContainer);
}
return $("<div>").addClass("cssload-bellContainer").append(loadContainer);
},
"get_component_mask": function(){
return $("<div>").addClass("mask_bg");
}
};
function get_opt_status(){
var get_opt_status = httpApi.hookGet("get_opt_status", true);
var result = {"stage": "", "text": "", "opt_follow": "0", "ads_pair": []};
if(typeof get_opt_status == "object"){
result.opt_follow = get_opt_status.opt_follow;
if(get_opt_status.opt_follow == "2"){
switch(get_opt_status.opt_stage){
case "1":
case "2":
case "3":
result.stage = str_AiMesh_Topology_EnvirDet;
result.text = AiMesh_Topology_EnvirDet_Desc;
break;
case "4":
result.stage = str_AiMesh_Topology_OptimNode;
result.text = get_opt_status.opt_model_name + "(" + get_opt_status.opt_mac + ")...";
break;
case "5":
result.stage = str_AiMesh_Topology_AntDet;
result.text = AiMesh_Topology_AntDet_Desc;
break;
case "6":
case "7":
case "8":
case "9":
var progress = "0";
var model_name = "";
var specific_data = get_opt_status.ads_pair.filter(function(item, index, array){
return (item.status == "2");
})[0];
if(specific_data != undefined){
model_name = specific_data.model_name;
progress = specific_data.progress;
result.ads_pair.push(specific_data);
}
result.stage = str_AiMesh_Topology_OptimAnt;
result.text = model_name + "..." + progress + "%";
break;
}
}
}
return result;
}
$(document).ready(initial_AiMesh);

/* ---- next ---- */

jQuery.fn.showTextHint = function(hintStr){
this.parent().children().remove(".fields_hint");
$("<div>")
.html(hintStr)
.addClass("fields_hint")
.appendTo(this.parent());
}
var faq_href = "https://nw-dlcdnet.asus.com/support/forward.html?model=&type=Faq&lang="+ui_lang+"&kw=&num=136";
function initial_system_settings() {
popupHint.init();
if(isSupport("qca_plc2")){
var gen_option = function(_node_info){
var mac = _node_info.mac;
var model_name = _node_info.model_name;
if(_node_info.ui_model_name != undefined && _node_info.ui_model_name != "")
model_name = _node_info.ui_model_name;
var display_text = htmlEnDeCode.htmlEncode(model_name) + " (" + mac + ")";
return $("<option></option>").attr({"value": mac}).text(display_text);
};
$("#sel_plc_master").append($('<option>', {value: "", text: "Auto"}));
var get_cfg_clientlist = httpApi.hookGet("get_cfg_clientlist");
get_cfg_clientlist.forEach(function(item, index, array){
var isReNode = (index == 0) ? false : true;
if(isReNode){
if("capability" in item){
if("21" in item.capability) {
var multiple_uplink_port = item.capability["21"];
if(multiple_uplink_port["Ports"] != undefined){
$.each(multiple_uplink_port["Ports"], function(index, value){
if(value.Type == "3"){//plc
if($('#sel_plc_master option[value="' + item.mac + '"]').length == 0)
$("#sel_plc_master").append(gen_option(item));
}
});
}
}
}
}
else{
$("#sel_plc_master").append(gen_option(item));
}
});
var cfg_plc_master = httpApi.nvramGet(["cfg_plc_master"]).cfg_plc_master;
if($('#sel_plc_master option[value="' + cfg_plc_master + '"]').length == 0){
$("#sel_plc_master").append($("<option></option>").attr({"value": cfg_plc_master}).text(htmlEnDeCode.htmlEncode(cfg_plc_master)));
}
$("#sel_plc_master option[value='" + cfg_plc_master + "']").attr("selected","selected");
$("#sel_plc_master").unbind("change").change(function(){
httpApi.nvramSet({
"action_mode" : "apply",
"cfg_plc_master" : $(this).val(),
"rc_service" : "restart_plc_master"
}, function(){
setTimeout(function(){
httpApi.nvramGet(["cfg_plc_master"], true);
},1000);
}());
});
var plc_master_faq_href = "https://nw-dlcdnet.asus.com/support/forward.html?model=&type=Faq&lang="+ui_lang+"&kw=&num=160";
$("#plc_master_hint").unbind("click").click(function(e){
e = e || event;
e.stopPropagation();
popupHint.show_hint();
var hint = "In a Powerline mesh network, we need one of the powerline devices to work as a Powerline Master, which can be a AiMesh router or a AiMesh node with a solid backhaul network to allow another mesh node to connect with it using powerline backhaul. In default , the mesh system selects AiMesh router as Powerline Master. You can select another PLC capable node as Powerline Master if the PLC performance on AiMesh router is not good enough.";
hint += "<br><br>";
hint += "<a href='" + plc_master_faq_href + "' target='_blank' class='text_link'>How to choose the best PLC master</a>";/* untranslated */
popupHint.set_text(hint);
popupHint.set_btn_ok();
popupHint.hide_btn("cancel");
});
}
else
$(".system_settings_bg.plc_master").hide();
if(isSupport("amas_eap")){
var amas_eap_bhmode = httpApi.nvramGet(["amas_eap_bhmode"]).amas_eap_bhmode;
if(amas_eap_bhmode == "0")
$(".system_settings_bg.eap .switch").addClass("off");
else
$(".system_settings_bg.eap .switch").addClass("on");
$(".system_settings_bg.eap .switch").unbind("click");
$(".system_settings_bg.eap .switch").click(function(e){
e = e || event;
e.stopPropagation();
var switch_status = $(".system_settings_bg.eap .switch").hasClass("on");
if(switch_status){// on to off
$(".system_settings_bg.eap .switch").toggleClass("off on").promise().done(function(){
showLoading(15);
httpApi.nvramSet({
"amas_eap_bhmode" : "0",
"action_mode" : "apply",
"rc_service" : "restart_wireless"
}, function(){
setTimeout(function(){
httpApi.nvramGet(["amas_eap_bhmode"],true);
if(typeof jstree_refresh == "function")
jstree_refresh();
},1000);
}());
$("#AiMesh_Topology #manage_block").find(".manage_conn_priority #conn_priority_select").attr("disabled", false);
});
}
else{//off to on
var wifi_backhaul_node_list = check_wifi_backhaul_node();
if(wifi_backhaul_node_list != ""){
var hint = "";
hint += "This feature is only available when all the node(s) are connected with an Ethernet cable."
hint += "<br><br>";
var model_list_hint = "* The following node(s) are not connected with an Ethernet cable currently.<br>#MODELLIST".replace("#MODELLIST", wifi_backhaul_node_list);
hint += $("<span>").addClass("text_emphasize").html(model_list_hint)[0].outerHTML;
hint += "<br><br>";
var $eap_faq = $("<span>").attr("id", "eap_faq").html("* You can read this <a id='wpa3FaqLink'>FAQ</a> for more information.");
$eap_faq.find("#wpa3FaqLink").attr("target", "_blank").addClass("text_link");
hint += $eap_faq[0].outerHTML;
popupHint.show_hint();
popupHint.set_text(hint);
popupHint.set_btn_ok();
popupHint.hide_btn("cancel");
}
else{
var getAllWlArray = function(){
var wlArrayRet = [{"title":"2.4 GHz", "ifname":"0", "suffix": ""}];
if(isSupport("triband")){
if(isSupport('wifi6e')){
wlArrayRet.push({"title":"5 GHz", "ifname":"1", "suffix": "_5G"});
wlArrayRet.push({"title":"6 GHz", "ifname":"2", "suffix": "_6G"});
}
else{
wlArrayRet.push({"title":"5 GHz-1", "ifname":"1", "suffix": "_5G-1"});
wlArrayRet.push({"title":"5 GHz-2", "ifname":"2", "suffix": "_5G-2"});
}
}
else if(isSupport("dualband") || isSupport('5G')){
wlArrayRet.push({"title":"5 GHz", "ifname":"1", "suffix": "_5G"})
}
if(isSupport('wigig'))
wlArrayRet.push({"title":"60 GHz", "ifname":"3", "suffix": "_60G"});
return wlArrayRet;
};
var Get_Component_WirelessInput = function(wlArray){
var container = $("<div>");
wlArray.forEach(function(wl, idx){
var wirelessAP = httpApi.nvramCharToAscii(["wl" + wl.ifname + "_ssid", "wl" + wl.ifname + "_wpa_psk", "wl" + wl.ifname + "_auth_mode_x"]);
var __container = $("<div>").addClass("wirelessBand");
$("<div>")
.addClass("inputTitleContainer")
.append($("<div>").addClass("inputTitle").html(wl.title + " Network Name (SSID)"))
.appendTo(__container);
$("<div>")
.addClass("inputContainer")
.append($("<input>")
.attr({
"id": "wireless_ssid_" + wl.ifname,
"type": "text",
"maxlength": "32",
"class": "textInput wlInput ssid",
"autocomplete": "off",
"autocorrect": "off",
"autocapitalize": "off",
"spellcheck": "false",
"data-role": "none",
"data-clear-btn": "true"
})
.keyup(function(e){
if(e.keyCode == 13)
$(".wlInput")[idx*2+1].focus();
})
.val(decodeURIComponent(wirelessAP["wl" + wl.ifname + "_ssid"]))
)
.appendTo(__container);
$("<div>")
.addClass("inputTitleContainer")
.append($("<div>").addClass("inputTitle").html(wl.title + " Network Password"))
.append(
$("<div>").addClass("secureInput icon_eye close").attr({"for":"wireless_key_" + wl.ifname}).unbind("click").click(function(){
var targetObj = $(this);
targetObj.toggleClass("close").toggleClass("open");
$.each(targetObj.attr("for").split(" "), function(i, val){
$("#"+val).prop("type", (function(){return targetObj.hasClass("icon_eye close") ? "password" : "text";}()));
});
})
)
.appendTo(__container);
$("<div>")
.addClass("inputContainer")
.append($("<input>")
.attr({
"id": "wireless_key_" + wl.ifname,
"type": "password",
"maxlength": "64",
"class": "textInput wlInput psk",
"autocomplete": "new-password",
"autocorrect": "off",
"autocapitalize": "off",
"spellcheck": "false",
"data-role": "none",
"data-clear-btn": "true"
})
.keyup(function(e){
if(e.keyCode == 13){
try{
$(".wlInput")[idx*2+2].focus();
}
catch(e){
apply.wireless();
}
}
})
.val(decodeURIComponent(wirelessAP["wl" + wl.ifname + "_wpa_psk"]))
)
.appendTo(__container);
container.append(__container);
})
container.find(".wlInput").keyup(function(e){
var nvramName = this.id.split("_")[1];
var referenceVal = this.value;
if(this.id.indexOf("_0") !== -1){
var wlArray = getAllWlArray();
for(var idx=1; idx<wlArray.length; idx++){
container.find("#wireless_" + nvramName + "_" + wlArray[idx].ifname).val(referenceVal + ((nvramName == "ssid" && referenceVal.length < 27) ? wlArray[idx].suffix : ""));
}
}
});
return container;
};
popupHint.show_hint(10);
var $hint_bg = $("<div>");
$hint_bg.append($("<div>").addClass("yellow_text").html("To make sure a good connection for your AiMesh system, please make sure you have connected all the node(s) to the uplink AP with ethernet cable(s)."));
$hint_bg.append($("<div>").html("Otherwise, your node(s) might lose its uplink connection."));
$hint_bg.append("<br>");
$hint_bg.append($("<div>").html("* If you have already set up connection priority for node(s), please confirm your setup match correspondingly."));
$hint_bg.append("<br>");
var not_support_list = check_not_support_nodes("ethernet_backhaul_mode");
if(not_support_list != "") {
var model_list_hint = "* The following node(s) do not fully support this feature temporarily.<br>#MODELLIST<br>Your configurations might not work as expected. Please regularly check your firmware version of the node(s) are up-to-date. ".replace("#MODELLIST", not_support_list);
$hint_bg.append($("<div>").addClass("yellow_text").html(model_list_hint));
$hint_bg.append("<br>");
}
var $eap_faq = $("<span>").attr("id", "eap_faq").html("* You can read this <a id='wpa3FaqLink'>FAQ</a> for more information.");
$eap_faq.find("#wpa3FaqLink").attr("target", "_blank").addClass("text_link");
$hint_bg.append($eap_faq);
$hint_bg.append($("<div>").addClass("divide_line"));
$hint_bg.append($("<div>").html("Before enabling Ethernet backhaul mode, please double confirm your WiFi network settings as below."));
$hint_bg.append($("<div>").addClass("height_space"));
var sc_status = "0";
if(isSupport("smart_connect")){
var $sc_switch_bg = $("<div>").addClass("switch_ctl_bg");
$sc_switch_bg.appendTo($hint_bg);
$sc_switch_bg.append($("<div>").addClass("title_text").html("Enable Smart Connect"));
var $sc_switch = $("<div>").addClass("switch");
sc_status = httpApi.nvramGet(["smart_connect_x"]).smart_connect_x;
$sc_switch.addClass(((sc_status == "0") ? "off" : "on"));
$sc_switch.appendTo($sc_switch_bg);
$sc_switch.unbind("click");
$sc_switch.click(function(e){
e = e || event;
e.stopPropagation();
$(this).toggleClass("off on").promise().done(function(){
if($(this).hasClass("on")){
var wlArray = [{"title":"", "ifname":"0"}];
$(".popup_hint_component #wlInputField").html(Get_Component_WirelessInput(wlArray));
$(".popup_hint_component .sc_item_list_bg").show();
$(".popup_hint_component .sc_item_list_bg .custom_radio_label").removeClass("checked").eq(0).addClass("checked");
}
else{
var wlArray = getAllWlArray();
$(".popup_hint_component #wlInputField").html(Get_Component_WirelessInput(wlArray));
$(".popup_hint_component .sc_item_list_bg").hide();
}
});
});
var sc_array = [];
if(wl_info.band2g_support && wl_info.band5g_support && (wl_info.band5g_2_support || wl_info.band6g_support)){
if(isSupport("wifi6e")){
sc_array.push({"text":"Tri-Band Smart Connect (2.4 GHz, 5 GHz and 6 GHz)", "value":"1"});
}
else{
sc_array.push({"text":"Tri-Band Smart Connect (2.4 GHz, 5 GHz-1 and 5 GHz-2)", "value":"1"});
sc_array.push({"text":"5 GHz Smart Connect (5 GHz-1 and 5 GHz-2)", "value":"2"});
}
}
else if(wl_info.band2g_support && wl_info.band5g_support)
sc_array.push({"text":"Dual-Band Smart Connect (2.4 GHz and 5 GHz)", "value":"1"});
var $sc_item_list_bg = $("<div>").addClass("sc_item_list_bg");
$sc_item_list_bg.appendTo($hint_bg);
sc_array.forEach(function(item, index, array){
var $sc_item_bg = $("<div>").addClass("custom_radio_text_bg");
$sc_item_bg.appendTo($sc_item_list_bg);
var $sc_item_check = $("<div>").addClass("custom_radio_bg").append($("<span>").addClass("custom_radio_label"));
if(index == "0")
$sc_item_check.find(".custom_radio_label").addClass("checked");
$sc_item_check.find(".custom_radio_label").attr({"sc_mode":item.value});
$sc_item_check.appendTo($sc_item_bg);
var $sc_item_text = $("<div>").addClass("custom_text").html(item.text);
$sc_item_text.appendTo($sc_item_bg);
$sc_item_bg.unbind("click");
$sc_item_bg.click(function(e){
e = e || event;
e.stopPropagation();
$(this).parent(".sc_item_list_bg").find(".custom_radio_label").removeClass("checked");
$(this).find(".custom_radio_label").addClass("checked");
var sc_mode = $(this).find(".custom_radio_label").attr("sc_mode");
var wlArray = getAllWlArray();
if(sc_mode == "1")
wlArray = [{"title":"", "ifname":"0"}];
else if(sc_mode == "2"){
if(isSupport("wifi6e"))
wlArray = [{"title":"2.4 GHz", "ifname":"0"}, {"title":"5 GHz and 6 GHz", "ifname":"1"}];
else
wlArray = [{"title":"2.4 GHz", "ifname":"0"}, {"title":"5 GHz-1 and 5 GHz-2", "ifname":"1"}];
}
$(this).closest(".hint_text").find("#wlInputField").html(Get_Component_WirelessInput(wlArray));
});
});
if(sc_status == "0")
$sc_item_list_bg.hide();
else
$sc_item_list_bg.show();
$hint_bg.append($("<div>").addClass("divide_line"));
}
var $wlInputField = $("<div>").attr({"id":"wlInputField"});
var wlArray = ((sc_status == "0") ? getAllWlArray() : [{"title":"", "ifname":"0"}]);
$wlInputField.html(Get_Component_WirelessInput(wlArray));
$wlInputField.appendTo($hint_bg);
popupHint.append_text_component($hint_bg);
popupHint.set_btn_ok(function(){
var wirelessValidator = function(band, type, $obj){
var hasBlank = function(objArray){
$wlInputField.find(".fields_hint").remove();
$.each(objArray, function(idx, $obj){
if($obj.val() == "")
$obj.showTextHint("Fields cannot be blank.");
})
if($wlInputField.find(".fields_hint").length > 0) return true;
};
var isWeakString = function(pwd, flag){
String.prototype.repeat = function(times){return (new Array(times + 1)).join(this);};
String.prototype.strReverse = function() {
var newstring = "";
for (var s=0; s<this.length; s++)
newstring = this.charAt(s) + newstring;
return newstring;
};
var termAlphas = "abcdefghijklmnopqrstuvwxyz";
var termNumerics = "01234567890";
var termSymbols = "~!@#$%^&*()_+";
var termKeyboards1 = "qwertyuiop";
var termKeyboards2 = "asdfghjkl";
var termCommon8 = ["adminpassword","loginpassword","passw0rd","password","useradmin","userpassword"];
var nSeqString = 0;
if(termAlphas.toLowerCase().indexOf(pwd) != -1 || termAlphas.strReverse().toLowerCase().indexOf(pwd) != -1) { nSeqString++; }
if(termNumerics.toLowerCase().indexOf(pwd) != -1 || termNumerics.strReverse().toLowerCase().indexOf(pwd) != -1) { nSeqString++; }
if(termSymbols.toLowerCase().indexOf(pwd) != -1 || termSymbols.strReverse().toLowerCase().indexOf(pwd) != -1) { nSeqString++; }
if(termKeyboards1.toLowerCase().indexOf(pwd) != -1 || termKeyboards1.strReverse().toLowerCase().indexOf(pwd) != -1) { nSeqString++; }
if(termKeyboards2.toLowerCase().indexOf(pwd) != -1 || termKeyboards2.strReverse().toLowerCase().indexOf(pwd) != -1) { nSeqString++; }
for(var s=0;s<termCommon8.length;s++)
if(pwd == termCommon8[s]){ nSeqString++; }
if(pwd == pwd.charAt(0).repeat(pwd.length)) { nSeqString++; }
if(nSeqString > 0)
return true;
else
return false;
};
if(hasBlank([$obj])) return false;
if(type == "ssid")
if(!validator.stringSSID($obj[0])) return false;
if(type == "key")
if(!validator.psk($obj[0])) return false;
if(type == "key" && is_KR_sku){
if(!validator.psk_KR($obj[0])) return false;
}
if(type == "key" && isWeakString($obj.val())){
if(!confirm("We suggest you to try a mix of letters, numbers, and symbols. Do you want to continue?")){
$obj.showTextHint("Please choose a more complex network password to improve your router&#39;s security.");
return false;
}
}
return true;
};
var valid_pass = true;
var wl_post_data = {};
$wlInputField.find(".wlInput").each(function(index){
var wl_obj_id = $(this).attr("id");
var type = wl_obj_id.split("_")[1];
var band = wl_obj_id.split("_")[2];
var handle_post_type = function(){
var str = "";
str += "wl";
str += band;
if(type == "ssid")
str += "_ssid";
else if(type == "key")
str += "_wpa_psk";
return str;
};
if(band != undefined){
if(!wirelessValidator(band, type, $(this))){
valid_pass = false;
return false;
}
var post_type = handle_post_type();
if(post_type != "")
wl_post_data[post_type] = $(this).val();
}
});
if(!valid_pass)
return false;
$(".system_settings_bg.eap .switch").toggleClass("off on").promise().done(function(){
showLoading(15);
var nvramSet_obj = {"amas_eap_bhmode": "3100", "action_mode" : "apply", "rc_service" : "restart_wireless"};
$.extend(true, nvramSet_obj, wl_post_data);
if(isSupport("smart_connect")){
var sc_enable = $sc_switch.hasClass("on");
var sc_mode = "0";
if(sc_enable)
sc_mode = $sc_item_list_bg.find(".custom_radio_label.checked").attr("sc_mode");
nvramSet_obj.smart_connect_x = sc_mode;
}
httpApi.nvramSet(nvramSet_obj, function(){
setTimeout(function(){
httpApi.nvramGet(["amas_eap_bhmode"],true);
if(typeof jstree_refresh == "function")
jstree_refresh();
},1000);
}());
$("#AiMesh_Topology #manage_block").find(".manage_conn_priority #conn_priority_select").attr("disabled", true);
$(".popup_hint_component").fadeOut();
});
}, false);
popupHint.set_btn_cancel();
}
$(".popup_hint_component #eap_faq").find("#wpa3FaqLink").attr("href", faq_href);
}
});
}
else
$(".system_settings_bg.eap").hide();
$(".system_settings_bg.led").hide();
$(".system_settings_bg.roaming_block").unbind("click");
$(".system_settings_bg.roaming_block").click(function(e){
e = e || event;
e.stopPropagation();
location.href = "/Advanced_Roaming_Block_Content.asp";
});
$(".system_settings_bg.reset").unbind("click");
$(".system_settings_bg.reset").click(function(e){
e = e || event;
e.stopPropagation();
recovery_eap_status();
popupHint.show_hint();
var reboot_time = eval("90");
var reboot_minutes = Math.ceil(reboot_time / 60);
var hint = "";
var not_support_list = check_not_support_nodes("manual_reset_default");
if(not_support_list == "") {
hint += "Your router and node(s) in the AiMesh system are going to be reset.It takes a few minutes to complete the process.";
hint += "<br>";
hint += "Are you sure you want to continue?";
}
else {
hint += "It takes about #MINUTES minutes to restore your AiMesh system to factory default setting.".replace("#MINUTES", reboot_minutes);
hint += "<br>";
hint += "Are you sure you want to continue?";
hint += "<br><br>";
var model_list_hint = "* The following node(s) do not fully support this feature temporarily. After resetting your router, please also manually reset your AiMesh node(s): #MODELLIST".replace("#MODELLIST", not_support_list);
hint += $("<span>").addClass("text_emphasize").html(model_list_hint)[0].outerHTML;
}
var lan_ipaddr = httpApi.nvramGet(["lan_ipaddr"]).lan_ipaddr;
var lan_ipaddr_ori = '192.168.50.1';
if(lan_ipaddr != lan_ipaddr_ori){
hint += "<br><br>";
hint += $("<span>").addClass("text_emphasize").html("* The default LAN IP of ZenWiFi XD5 is 192.168.1.1.\nIf you can't back setting page later, please renew IP configuration of your computer.".replace("192.168.1.1", lan_ipaddr_ori).replace("\n", '<br>'))[0].outerHTML;
}
popupHint.set_text(hint);
popupHint.set_btn_ok(function(){
showLoading(reboot_time);
httpApi.nvramSet({"action_mode": "reset_default"});
setTimeout(function(){
var interval_isAlive = setInterval(function(){
httpApi.isAlive("", lan_ipaddr_ori, function(){ clearInterval(interval_isAlive); location.href = "/";});
}, 2000);
}, 5000);
});
popupHint.set_btn_cancel();
});
$(".system_settings_bg.reboot").unbind("click");
$(".system_settings_bg.reboot").click(function(e){
e = e || event;
e.stopPropagation();
recovery_eap_status();
popupHint.show_hint();
var reboot_time = eval("90");
var reboot_minutes = Math.ceil(reboot_time / 60);
var hint = "";
var not_support_list = check_not_support_nodes("manual_reboot");
if(not_support_list == "")
hint = "Your router and node(s) in the AiMesh system are going to reboot.It takes a few minutes to complete the process.<br>Are you sure you want to continue?";
else {
hint += "Rebooting the router will cause all connected devices to lose the Internet connectivity and it takes around #MINUTES minutes. All devices will be reconnected again while the reboot completed.".replace("#MINUTES", reboot_minutes);/* untranslated */
hint += "<br>";
hint += "Are you sure you want to continue?";
hint += "<br><br>";
var model_list_hint = "* The following node(s) do not fully support this feature temporarily. Please manually reboot your AiMesh node(s): #MODELLIST".replace("#MODELLIST", not_support_list);
hint += $("<span>").addClass("text_emphasize").html(model_list_hint)[0].outerHTML;
}
popupHint.set_text(hint);
popupHint.set_btn_ok(function(){
showLoading(reboot_time);
httpApi.nvramSet({"action_mode": "device_reboot"});
var lan_ipaddr = httpApi.nvramGet(["lan_ipaddr"]).lan_ipaddr;
setTimeout(function(){
var interval_isAlive = setInterval(function(){
httpApi.isAlive("", lan_ipaddr, function(){ clearInterval(interval_isAlive); location.href = "/";});
}, 2000);
}, 5000);
});
popupHint.set_btn_cancel();
});
}
var popupHint = {
"init" : function(){
var $popupHint = $("<div>");
$popupHint.appendTo($(".popup_hint_component"));
$("#popup_hint_component").after($popupHint);
$popupHint.addClass("popup_hint_component popup_hint_bg");
$popupHint.attr({"id":"popup_hint_bg", "onselectstart":"false"});
$("<div>").addClass("hint_text").appendTo($popupHint);
var $action_bg = $("<div>").addClass("action_bg").appendTo($popupHint);
var $action_cancel = $("<input/>").attr({"id":"action_cancel", "type":"button", "value":"Cancel"}).addClass("button_gen");
var $action_ok = $("<input/>").attr({"id":"action_ok", "type":"button", "value":"OK"}).addClass("button_gen");
$action_bg.append($action_cancel).append($action_ok);
},
"show_hint" : function(_top){
$(".popup_hint_component").fadeIn();
var top = 100;
if(_top != undefined && _top != "")
top = _top;
adjust_panel_block_top("popup_hint_bg", top);
},
"set_text" : function(_text){
$(".popup_hint_component .hint_text").html(_text);
},
"append_text_component" : function(_component){
$(".popup_hint_component .hint_text").empty();
$(".popup_hint_component .hint_text").append(_component);
},
set_btn_ok : function(_fun, _hide){
$(".popup_hint_component .action_bg #action_ok").show();
$(".popup_hint_component .action_bg #action_ok").unbind("click");
$(".popup_hint_component .action_bg #action_ok").click(function(e){
e = e || event;
e.stopPropagation();
if(_fun)
_fun();
if(_hide == undefined || _hide == true)
$(".popup_hint_component").fadeOut();
});
},
set_btn_cancel : function(_fun){
$(".popup_hint_component .action_bg #action_cancel").show();
$(".popup_hint_component .action_bg #action_cancel").unbind("click");
$(".popup_hint_component .action_bg #action_cancel").click(function(e){
e = e || event;
e.stopPropagation();
if(_fun)
_fun();
$(".popup_hint_component").fadeOut();
});
},
"hide_btn" : function(_type){
$(".popup_hint_component .action_bg #action_" + _type + "").hide();
}
};
function check_not_support_nodes(_feature) {
var not_support_list = "";
var get_cfg_clientlist = httpApi.hookGet("get_cfg_clientlist");
get_cfg_clientlist.forEach(function(item, index, array){
var isReNode = (index == 0) ? false : true;
var node_capability = httpApi.aimesh_get_node_capability(item);
if(item.online == "0" || (!node_capability[_feature] && _feature != "manual_reset_default")) {
if(not_support_list != "")
not_support_list += ", ";
if(item.ui_model_name == undefined || item.ui_model_name == "")
not_support_list += item.model_name;
else
not_support_list += item.ui_model_name;
not_support_list += " (" + node_location_translate(item, isReNode) + ")";
}
});
return not_support_list;
};
function check_wifi_backhaul_node() {
var wifi_backhaul_list = "";
var get_cfg_clientlist = httpApi.hookGet("get_cfg_clientlist");
get_cfg_clientlist.forEach(function(item, index, array){
var isReNode = (index == 0) ? false : true;
if(isReNode && item.online == "1" && (item.re_path != "1" && item.re_path != "16" && item.re_path != "32" && item.re_path != "64") && handle_re_path(item.re_path) > 0){
if(wifi_backhaul_list != "")
wifi_backhaul_list += ", ";
if(item.ui_model_name == undefined || item.ui_model_name == "")
wifi_backhaul_list += item.model_name;
else
wifi_backhaul_list += item.ui_model_name;
wifi_backhaul_list += " (" + node_location_translate(item, isReNode) + ")";
}
});
return wifi_backhaul_list;
}
function recovery_eap_status() {
if(isSupport("amas_eap")){
var amas_eap_bhmode = httpApi.nvramGet(["amas_eap_bhmode"]).amas_eap_bhmode;
var switch_status = $(".system_settings_bg.eap .switch").hasClass("on");
if(amas_eap_bhmode == "0" && switch_status)
$(".system_settings_bg.eap .switch").toggleClass("off on");
}
}
function node_location_translate(_node_info, _isReNode){
var result = "Home";
var node_location_text = "Home";
if(_isReNode){
if("config" in _node_info) {
if("misc" in _node_info.config) {
if("cfg_alias" in _node_info.config.misc) {
if(_node_info.config.misc.cfg_alias != "")
node_location_text = _node_info.config.misc.cfg_alias;
}
}
}
}
else{
var alias = _node_info.alias;
if(alias != _node_info.mac)
node_location_text = alias;
}
var specific_location = aimesh_location_arr.filter(function(item, index, _array){
return (item.value == node_location_text);
})[0];
if(specific_location != undefined){
result = specific_location.text;
}
else{
result = node_location_text;
}
return htmlEnDeCode.htmlEncode(result);
}
function handle_re_path(_re_path){
var result = parseInt(_re_path);
return ((isNaN(result)) ? 0 : result);
}
$(document).ready(initial_system_settings);
